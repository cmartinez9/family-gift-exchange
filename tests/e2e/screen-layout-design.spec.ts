import {expect, test, type Page} from "@playwright/test";

async function shortScreen(page: Page, helping: boolean, pushed: boolean) {
  await page.goto("/dev/design");
  await expect(page.getByRole("heading", {name: "The design system", exact: true})).toBeVisible();
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  const banner = helping ? await page.locator("[data-mode-banner]").evaluate((element) => element.outerHTML) : null;
  if (pushed) {
    // Warm the route's development compile before using the gallery's client navigation.
    const link = page.getByRole("link", {name: "Open a pushed page", exact: true});
    const href = await link.getAttribute("href");
    await expect(await page.request.get(new URL(href!, page.url()).href)).toBeOK();
    await link.click();
    await expect(page.getByRole("heading", {name: "A pushed page", exact: true})).toBeVisible();
  }
  await page.evaluate((banner) => {
    const screen = document.querySelector("main")!;
    const content = screen.firstElementChild!;
    const heading = content.querySelector("h1")!;
    content.replaceChildren(heading);
    screen.querySelector("[data-actions]")?.remove();
    if (banner) document.body.insertAdjacentHTML("afterbegin", banner);
    document.querySelector("nextjs-portal")?.remove();
    window.scrollTo(0, 0);
  }, banner);
  await page.evaluate(() => document.fonts.ready);
}

async function layout(page: Page) {
  return page.evaluate(() => {
    const screen = document.querySelector("main")!.getBoundingClientRect();
    const banner = document.body.querySelector(":scope > [data-mode-banner]")?.getBoundingClientRect();
    const body = getComputedStyle(document.body);
    return {
      scroll: document.documentElement.scrollHeight - window.innerHeight,
      screenTop: screen.top,
      screenBottom: screen.bottom,
      bannerBottom: banner?.bottom ?? parseFloat(body.paddingTop),
      bannerHeight: banner?.height ?? 0,
      availableBottom: window.innerHeight - parseFloat(body.paddingBottom),
    };
  });
}

for (const pushed of [false, true]) {
  for (const helping of [false, true]) {
    test(`${pushed ? "pushed" : "tab"} screens share the viewport ${helping ? "with" : "without"} the helping banner`, async ({page}) => {
      await page.emulateMedia({reducedMotion: "reduce"});
      await shortScreen(page, helping, pushed);
      for (const viewport of [{width: 390, height: 844}, {width: 195, height: 422}, {width: 844, height: 390}]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => {
          document.documentElement.style.setProperty("--safe-top", "24px");
          document.documentElement.style.setProperty("--safe-bottom", "16px");
        });
        const result = await layout(page);
        expect(result.scroll).toBeLessThanOrEqual(1);
        expect(result.screenTop).toBeCloseTo(result.bannerBottom, 0);
        expect(result.screenBottom).toBeCloseTo(result.availableBottom, 0);
        if (helping && viewport.width === 195) expect(result.bannerHeight).toBeGreaterThan(56);
      }
      if (helping) {
        await page.locator("body > [data-mode-banner]").evaluate((element) => element.remove());
        const result = await layout(page);
        expect(result.scroll).toBeLessThanOrEqual(1);
        expect(result.screenTop).toBe(24);
        expect(result.screenBottom).toBeCloseTo(result.availableBottom, 0);
      }
    });
  }
}

test("overflowing screen content remains reachable above the tab bar", async ({page}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.goto("/dev/design");
  await expect(page.getByRole("heading", {name: "The design system", exact: true})).toBeVisible();
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  await page.evaluate(() => {
    const banner = document.querySelector("[data-mode-banner]")!;
    document.body.prepend(banner);
  });
  const icons = page.getByRole("heading", {name: "Icons", exact: true});
  await icons.scrollIntoViewIfNeeded();
  await expect(icons).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const end = await page.locator("main").evaluate((element) => element.getBoundingClientRect().bottom);
  const tabs = await page.getByRole("navigation", {name: "Tabs", exact: true}).boundingBox();
  expect(tabs).not.toBeNull();
  expect(end).toBeLessThanOrEqual(tabs!.y);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

// The home-screen app on an iPhone 17 Pro: a 62px status bar and a 34px home-indicator strip, which the
// test browser reports as 0, so they are set by hand.
test("content passes under the ground at the status bar and ends clear of the tab bar", async ({page}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.setViewportSize({width: 402, height: 874});
  await page.goto("/dev/design");
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  await expect(page.locator(".fge-status-edge > .fge-status-fade").first()).toBeAttached();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-top", "62px");
    document.documentElement.style.setProperty("--safe-bottom", "34px");
    document.querySelector("nextjs-portal")?.remove();
  });
  const measure = () => page.evaluate(() => {
    const edge = document.querySelector(".fge-status-edge")!;
    const style = getComputedStyle(edge);
    const fade = getComputedStyle(edge.querySelector(".fge-status-fade")!);
    // the gallery also shows a demo bar inside the page; the real one is the shared layout's
    const bar = document.querySelector("nav.fge-tabbar[aria-label='Tabs']")!.getBoundingClientRect();
    return {
      top: edge.getBoundingClientRect().top, height: edge.getBoundingClientRect().height, z: Number(style.zIndex),
      ground: style.backgroundColor, pageGround: getComputedStyle(document.body).backgroundColor,
      fadeHeight: parseFloat(fade.height), fadeOpacity: Number(fade.opacity),
      bar: {bottom: innerHeight - bar.bottom, height: bar.height, left: bar.left, top: bar.top},
      main: document.querySelector("main")!.getBoundingClientRect().bottom,
    };
  });
  let result = await measure();
  // the ground covers the status bar on top of the page; at rest its fade is off, so the first row is crisp
  expect(result).toMatchObject({top: 0, height: 62, fadeHeight: 16, fadeOpacity: 0});
  expect(result.ground).toBe(result.pageGround);
  expect(result.z).toBeGreaterThan(10);
  // the tab bar keeps its placement: 72px, 26px above the home indicator's strip, 16px in
  expect(result.bar).toMatchObject({bottom: 60, height: 72, left: 16});
  // once scrolled, the fade shows; at the end of the page, the last of it ends clear of the tab bar
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await measure()).fadeOpacity).toBe(1);
  result = await measure();
  // Scroll offsets round to whole CSS pixels while layout can end on a fractional pixel.
  expect(result.main).toBeLessThanOrEqual(result.bar.top + 1);
  // a control above the screen, revealed as focus moving back up or an anchor reveals it (at the nearest
  // edge), stops clear of the ground and its fade, never under the clock
  const revealed = await page.evaluate(() => {
    const target = [...document.querySelectorAll<HTMLElement>("main :is(a[href], button:not([disabled]))")].find((element) => {
      const {top, height} = element.getBoundingClientRect();
      return height > 0 && top < -innerHeight && top + scrollY > innerHeight;
    });
    target?.scrollIntoView({block: "nearest"});
    return target?.getBoundingClientRect().top;
  });
  expect(revealed).toBeGreaterThanOrEqual(62 + 16 - 1);
  // with no status bar to clear, it is nothing
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-top", "0px"));
  result = await measure();
  expect(result.height).toBe(0);
  expect(result.fadeHeight).toBe(0);
});
