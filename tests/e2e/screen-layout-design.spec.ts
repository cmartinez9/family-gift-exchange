import {expect, test, type Page} from "@playwright/test";

async function shortScreen(page: Page, helping: boolean, pushed: boolean) {
  await page.goto("/dev/design");
  await expect(page.getByRole("heading", {name: "The design system", exact: true})).toBeVisible();
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  const banner = helping ? await page.locator("[data-mode-banner]").evaluate((element) => element.outerHTML) : null;
  if (pushed) {
    await page.getByRole("link", {name: "Open a pushed page", exact: true}).click();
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
test("content passes under the ground at both ends, never under the clock or the tab bar", async ({page}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.setViewportSize({width: 402, height: 874});
  await page.goto("/dev/design");
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-top", "62px");
    document.documentElement.style.setProperty("--safe-bottom", "34px");
    document.querySelector("nextjs-portal")?.remove();
  });
  const edges = () => page.evaluate(() => {
    // the gallery also shows a demo bar inside the page; the real one is the shared layout's
    const real = (selector: string) => selector === ".fge-tabbar" ? "nav.fge-tabbar[aria-label='Tabs']" : selector;
    const box = (selector: string) => document.querySelector(real(selector))!.getBoundingClientRect();
    const style = (selector: string) => getComputedStyle(document.querySelector(real(selector))!);
    const bar = box(".fge-tabbar");
    return {
      status: {top: box(".fge-status-edge").top, height: box(".fge-status-edge").height, image: style(".fge-status-edge").backgroundImage,
        z: Number(style(".fge-status-edge").zIndex)},
      edge: {top: box(".fge-tabbar-edge").top, bottom: box(".fge-tabbar-edge").bottom, z: Number(style(".fge-tabbar-edge").zIndex)},
      bar: {top: bar.top, bottom: innerHeight - bar.bottom, height: bar.height, left: bar.left, z: Number(style(".fge-tabbar").zIndex)},
      main: box("main").bottom,
      height: innerHeight,
    };
  });
  let result = await edges();
  // the ground covers the status bar and fades out 16px under it
  expect(result.status).toMatchObject({top: 0, height: 78});
  expect(result.status.image).toContain("linear-gradient");
  expect(result.status.z).toBeGreaterThan(10);
  // the tab bar itself is where it was: an ink pill, 72px, 26px above the home indicator's strip, 16px in
  expect(result.bar).toMatchObject({bottom: 60, height: 72, left: 16});
  // its soft edge runs from the bottom of the screen to 28px above the bar, under it
  expect(result.edge.bottom).toBe(result.height);
  expect(result.edge.top).toBe(result.bar.top - 28);
  expect(result.edge.z).toBeLessThan(result.bar.z);
  // at the end of the page, the last of it has scrolled clear of the soft edge
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  result = await edges();
  expect(result.main).toBeLessThanOrEqual(result.edge.top + 0.5);
  // with no status bar to clear, the status edge is nothing
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-top", "0px"));
  expect((await edges()).status.height).toBe(0);
});

