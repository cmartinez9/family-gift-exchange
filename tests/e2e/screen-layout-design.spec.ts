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
