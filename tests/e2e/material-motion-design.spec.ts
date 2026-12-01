import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {expect, test} from "@playwright/test";
import sharp from "sharp";
import {Actions} from "../../src/components/ui/actions";
import {DURATION, EASE} from "../../src/components/ui/motion/easing";

const pixel = (buffer: Buffer, left: number, top: number) =>
  sharp(buffer).extract({left, top, width: 1, height: 1}).removeAlpha().raw().toBuffer();

test("the status wool visibly interpolates red to pine with the page curve", async ({page}) => {
  await page.emulateMedia({reducedMotion: "no-preference"});
  await page.goto("/dev/design");
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-top", "62px"));
  const edge = page.locator(".fge-status-edge").first();
  const link = page.getByRole("link", {name: "Open a pushed page", exact: true});
  await expect(await page.request.get(new URL("/dev/design/push", page.url()).href)).toBeOK();
  await link.scrollIntoViewIfNeeded();
  const before = await pixel(await edge.screenshot({scale: "css"}), 120, 20);
  await edge.evaluate(element => element.addEventListener("transitionrun", () => {
    element.getAnimations({subtree: true}).forEach(animation => animation.pause());
  }));
  await link.click();
  await expect(page.getByRole("heading", {name: "A pushed page", exact: true})).toBeVisible();
  await expect.poll(() => edge.evaluate(element => element.getAnimations().filter(animation =>
    animation instanceof CSSTransition && animation.transitionProperty === "background-color").length)).toBe(1);
  const timing = await edge.evaluate(async element => {
    const animations = element.getAnimations({subtree: true});
    await Promise.all(animations.map(animation => animation.ready));
    return animations.find(animation => animation instanceof CSSTransition && animation.transitionProperty === "background-color")!.effect!.getTiming();
  });
  expect(timing.duration).toBe(DURATION.page);
  expect(timing.easing).toBe(EASE.page);
  // WebKit's native snapshot has its own captured clock. Once it leaves, seeking the paused
  // element samples its material paint rather than a frame still playing in that snapshot.
  await page.waitForFunction(() => document.getAnimations().every(animation =>
    !(animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition")));
  const samples: Buffer[] = [];
  for (const fraction of [0, 0.5, 1]) {
    await edge.evaluate(async (element, fraction) => {
      for (const animation of element.getAnimations({subtree: true})) {
        const timing = animation.effect!.getTiming();
        animation.currentTime = Number(timing.delay) + Number(timing.duration) * fraction;
      }
      await new Promise(requestAnimationFrame);
    }, fraction);
    samples.push(await pixel(await edge.screenshot({scale: "css"}), 120, 20));
  }
  expect(Math.max(...samples[0].map((channel, index) => Math.abs(channel - before[index])))).toBeLessThanOrEqual(2);
  expect(new Set(samples.map(sample => sample.toString("hex"))).size).toBe(3);
  expect(samples[0][0]).toBeGreaterThan(samples[1][0]);
  expect(samples[1][0]).toBeGreaterThan(samples[2][0]);
  expect(samples[2][1]).toBeGreaterThan(samples[2][0]);
  await edge.evaluate(element => element.getAnimations({subtree: true}).forEach(animation => animation.finish()));
});

test("shared action surfaces cover scrolling content with opaque wool", async ({page}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.goto("/dev/design");
  await expect(page.getByRole("navigation", {name: "Tabs", exact: true})).toBeVisible();
  const markup = renderToStaticMarkup(createElement(Actions, {style: {position: "absolute", bottom: 0, width: "100%", height: 160}},
    createElement("button", {type: "button"}, "Continue")));
  await page.evaluate(markup => {
    const fixture = document.createElement("div");
    fixture.id = "actions-fixture";
    fixture.style.cssText = "position:fixed;inset:0;z-index:1000;background:magenta";
    fixture.innerHTML = markup;
    document.body.append(fixture);
  }, markup);
  const height = page.viewportSize()!.height;
  const before = await pixel(await page.screenshot({scale: "css"}), 4, height - 30);
  await page.locator("#actions-fixture").evaluate(element => { element.style.background = "cyan"; });
  const after = await pixel(await page.screenshot({scale: "css"}), 4, height - 30);
  expect(after).toEqual(before);
  expect(after[0]).toBeGreaterThan(100);
  expect(after[2]).toBeLessThan(100);
});
