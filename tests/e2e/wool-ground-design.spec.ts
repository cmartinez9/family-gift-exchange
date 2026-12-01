import {expect, test, type Page} from "@playwright/test";
import sharp from "sharp";

async function groundPixels(page: Page, safeTop: number) {
  const actual = await page.screenshot({scale: "css"});
  await page.evaluate(() => {
    for (const element of document.body.children) {
      if (element instanceof HTMLElement && !element.classList.contains("fge-wool-backdrop")) {
        element.style.setProperty("visibility", "hidden", "important");
      }
    }
  });
  const reference = await page.screenshot({scale: "css"});
  await page.evaluate(() => {
    for (const element of document.body.children) {
      if (element instanceof HTMLElement) element.style.removeProperty("visibility");
    }
  });
  const {width, height} = page.viewportSize()!;
  const regions = [{left: 4, top: Math.floor(safeTop / 3)}, {left: 2, top: safeTop + 2},
    {left: 4, top: height - 18}, {left: width - 14, top: height - 18}];
  for (const region of regions) {
    const extract = (buffer: Buffer) => sharp(buffer).extract({...region, width: 10, height: 8}).removeAlpha().raw().toBuffer();
    const [a, b] = await Promise.all([extract(actual), extract(reference)]);
    // Linux Chromium renders the shared wool up to 3/255 apart from macOS, not visible as a band.
    expect(Math.max(...a.map((channel, index) => Math.abs(channel - b[index])))).toBeLessThanOrEqual(4);
  }
  const tile = await sharp(actual).extract({...regions[0], width: 10, height: 8}).removeAlpha().raw().toBuffer();
  const green = [...tile].filter((_, index) => index % 3 === 1);
  expect(Math.max(...green) - Math.min(...green)).toBeGreaterThan(2);
}

for (const viewport of [{width: 402, height: 874, small: 730, safe: 62},
  {width: 375, height: 667, small: 550, safe: 20}, {width: 440, height: 956, small: 800, safe: 62}]) {
  for (const pine of [false, true]) {
    for (const standalone of [false, true]) {
      test(`wool fills ${viewport.width}x${viewport.height} in ${pine ? "pine" : "red"} ${standalone ? "standalone" : "Safari"} state`, async ({page}, info) => {
        await page.setViewportSize({width: viewport.width, height: viewport.height});
        await page.emulateMedia({reducedMotion: "reduce"});
        await page.addInitScript(standalone => {
          Object.defineProperty(navigator, "standalone", {value: standalone});
          const original = window.matchMedia.bind(window);
          window.matchMedia = query => {
            const result = original(query);
            if (query === "(display-mode: standalone)") Object.defineProperty(result, "matches", {value: standalone});
            return result;
          };
        }, standalone);
        await page.goto(pine ? "/dev/design/push" : "/dev/design");
        await expect(page.getByRole("heading", {name: pine ? "A pushed page" : "The design system", exact: true})).toBeVisible();
        if (!pine) await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", pine ? "#135C3E" : "#B41C30");
        await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--wool-height"))).not.toBe("");
        await expect(page.locator(".fge-status-edge > .fge-status-fade").first()).toBeAttached();
        await page.evaluate(safe => {
          document.documentElement.style.setProperty("--safe-top", `${safe}px`);
          document.documentElement.style.setProperty("--safe-bottom", "34px");
          const space = document.createElement("div");
          space.style.height = "2000px";
          document.querySelector("[data-screen-body]")!.append(space);
          document.querySelector("nextjs-portal")?.remove();
          window.scrollTo(0, 500);
        }, viewport.safe);
        const expected = pine ? "rgb(19, 92, 62)" : "rgb(180, 28, 48)";
        await expect(page.locator("html")).toHaveCSS("background-color", expected);
        await expect(page.locator("body")).toHaveCSS("background-color", expected);
        await expect(page.locator("main")).toHaveCSS("background-color", expected);
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", pine ? "#135C3E" : "#B41C30");
        await expect(page.locator(".fge-status-edge")).toHaveAttribute("data-scrolled", "");
        const origin = await page.locator("h1").evaluate(element => element.getBoundingClientRect().top);
        const size = await page.locator(".fge-wool-backdrop").evaluate(element => getComputedStyle(element).backgroundSize);
        for (const height of [viewport.height, viewport.small, viewport.height]) {
          await page.setViewportSize({width: viewport.width, height});
          await expect(page.locator(".fge-wool-backdrop")).toHaveCSS("background-size", size);
          expect(await page.locator("h1").evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(origin, 0);
          await groundPixels(page, viewport.safe);
        }
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await groundPixels(page, viewport.safe);
        await page.screenshot({path: info.outputPath("full-bleed-wool.png"), fullPage: false});
      });
    }
  }
}
