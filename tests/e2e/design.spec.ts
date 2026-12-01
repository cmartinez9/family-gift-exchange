import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import {expect, test, type Page} from "@playwright/test";

// The design gallery runs under `next dev` (see playwright.config.ts): it is development only.

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function axe(page: Page) {
  const results = await new AxeBuilder({page}).analyze();
  return results.violations.map(({id, impact, nodes}) => ({id, impact, targets: nodes.map((node) => node.target.join(" "))}));
}

async function open(page: Page) {
  await page.goto("/dev/design");
  await expect(page.getByRole("heading", {level: 1, name: "The design system"})).toBeVisible();
}

test.describe("the design gallery", () => {
  test("renders every component and state with no accessibility violations", async ({page}) => {
    const errors = collectErrors(page);
    await open(page);
    for (const section of ["Colour", "Type", "Stitched lettering", "Knit", "Yarn blocks", "Gift items", "Buttons", "Navigation",
      "Inputs", "PIN", "Step bar", "Countdown", "Empty, loading and error", "Sheets", "Toasts", "Motion", "Haptics", "Icons"]) {
      await expect(page.getByRole("heading", {level: 2, name: section, exact: true})).toBeAttached();
    }
    // stitched words carry real text
    await expect(page.locator("[data-countdown='24']")).toContainText("24");
    await expect(page.locator("[data-pass]").first()).toContainText("BETO");
    // the floating tab bar from the shared host, with this tab current
    await expect(page.getByRole("navigation", {name: "Tabs", exact: true}).getByRole("link", {name: "Home"})).toHaveAttribute("aria-current", "page");
    expect(await axe(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("finished knitting releases its animation effects and leaves every stitch visible", async ({page}) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    await open(page);
    await page.getByRole("button", {name: "Knit them again", exact: true}).click();
    const word = page.locator("#stitched [data-stitched='knit']").first();
    const count = await word.evaluate((element) => {
      const animations = element.getAnimations({subtree: true});
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animations.length;
    });
    expect(count).toBeGreaterThan(0);
    await expect(word.locator("path").first()).toHaveCSS("opacity", "0");
    await word.evaluate(async (element) => {
      const animations = element.getAnimations({subtree: true});
      for (const animation of animations) {
        animation.play();
        animation.finish();
      }
      await Promise.all(animations.map((animation) => animation.finished));
    });
    await expect.poll(() => word.evaluate((element) => element.getAnimations({subtree: true}).length)).toBe(0);
    expect(await word.locator("path").evaluateAll((stitches) => stitches.every((stitch) => getComputedStyle(stitch).opacity === "1"))).toBe(true);
  });

  test("the step bar interpolates yarn colour and shading with the original stagger", async ({page}, info) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    await open(page);
    const bar = page.locator('[data-step-bar="gallery"]');
    const finished = bar.locator(".fge-strip").nth(1);
    await finished.scrollIntoViewIfNeeded();
    await finished.evaluate(element => {
      const stitch = element.querySelector(".fge-ss")!;
      getComputedStyle(stitch).getPropertyValue("fill");
      element.setAttribute("data-knitting", "true");
      element.setAttribute("data-state", "done");
      getComputedStyle(stitch).getPropertyValue("fill");
      element.getAnimations({subtree: true}).forEach(animation => animation.pause());
    });
    await bar.evaluate(element => Promise.all(element.getAnimations({subtree: true}).map(animation => animation.ready)));
    const timings = await finished.locator(".fge-ss").evaluateAll(stitches => stitches.map(element => {
      const style = getComputedStyle(element);
      return {duration: parseFloat(style.transitionDuration) * 1000,
        delay: parseFloat(style.transitionDelay) * 1000, easing: style.transitionTimingFunction};
    }));
    expect(timings).toHaveLength(24);
    for (const [index, timing] of timings.entries()) {
      expect(timing.duration).toBe(180);
      expect(timing.delay).toBeCloseTo(index * 14);
      expect(timing.easing).toBe("linear");
    }
    const fills = await finished.locator(".fge-ss").last().evaluate(async element => {
      const animation = element.getAnimations().find(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === "fill")!;
      const fills: string[] = [];
      for (const time of [0, 90, 180]) {
        animation.currentTime = Number(animation.effect!.getTiming().delay) + time;
        await new Promise(requestAnimationFrame);
        fills.push(getComputedStyle(element).fill);
      }
      return fills;
    });
    expect(new Set(fills).size).toBe(3);
    expect(fills.every(fill => /^rgba?\(/.test(fill))).toBe(true);
    expect(fills.at(-1)).toBe("rgb(255, 247, 236)");
    const shade = await finished.locator(".fge-ss-white").last().evaluate(async element => {
      const animation = element.getAnimations()[0];
      const timing = animation.effect!.getTiming();
      const opacities: number[] = [];
      for (const time of [0, 90, 180]) {
        animation.currentTime = Number(timing.delay) + time;
        await new Promise(requestAnimationFrame);
        opacities.push(Number(getComputedStyle(element).opacity));
      }
      return {duration: timing.duration, easing: timing.easing, opacities};
    });
    expect(shade).toEqual({duration: 180, easing: "linear", opacities: [0, 0.5, 1]});
    await finished.evaluate(async element => {
      element.getAnimations({subtree: true}).forEach(animation => {
        animation.currentTime = Number(animation.effect!.getTiming().delay) + 90;
      });
      await new Promise(requestAnimationFrame);
      const svg = element as SVGSVGElement;
      svg.style.width = "360px";
      svg.style.height = "55px";
      svg.style.flex = "none";
      const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      background.setAttribute("data-test-background", "");
      background.setAttribute("width", "100%");
      background.setAttribute("height", "100%");
      background.setAttribute("fill", "black");
      svg.prepend(background);
    });
    const black = await finished.screenshot({scale: "css"});
    await finished.locator("[data-test-background]").evaluate(element => element.setAttribute("fill", "white"));
    const white = await finished.screenshot({scale: "css"});
    const pixel = (buffer: Buffer) => sharp(buffer).extract({left: 7, top: 41, width: 1, height: 1}).removeAlpha().raw().toBuffer();
    expect(await pixel(black)).toEqual(await pixel(white));
    await finished.evaluate(element => {
      element.querySelector("[data-test-background]")!.remove();
      element.removeAttribute("style");
    });
    await bar.evaluate(element => element.getAnimations({subtree: true}).forEach(animation => animation.finish()));
    await expect(finished.locator(".fge-ss").first()).toHaveCSS("opacity", "1");
    await expect(finished.locator(".fge-ss-white").first()).toHaveCSS("opacity", "1");
    await bar.screenshot({path: info.outputPath("step-bar-shaded.png")});
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.getByRole("button", {name: "Next step", exact: true}).click();
    await expect(bar.locator(".fge-strip").nth(1)).toHaveAttribute("data-state", "done");
    expect(await bar.evaluate(element => element.getAnimations({subtree: true}).length)).toBe(0);
  });

  test("honours reduced motion: words appear without knitting and the gift opens at once", async ({page}) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await open(page);
    const running = await page.locator(".fge-knit .fge-st").evaluateAll((stitches) =>
      stitches.reduce((count, stitch) => count + stitch.getAnimations().length, 0));
    expect(running).toBe(0);
    const reveal = page.locator("[data-demo='reveal']");
    await reveal.getByRole("button", {name: "Or tap here to open it"}).click();
    await expect(reveal.locator("[data-reveal]")).toHaveAttribute("data-reveal", "revealed");
    await expect(reveal.getByRole("progressbar", {name: "Unravelling"})).toHaveAttribute("aria-valuenow", "100");
    await expect(reveal.getByRole("button", {name: "See Beto's list"})).toBeVisible();
    await expect(reveal.locator("[data-reveal-next]")).toHaveCSS("opacity", "1");
    expect(await axe(page)).toEqual([]);
  });

  test("the reveal unravels while the gift is held and keeps pulled rows when let go", async ({page}) => {
    await open(page);
    const reveal = page.locator("[data-demo='reveal']");
    const gift = reveal.getByRole("button", {name: /The knitted gift/});
    await gift.scrollIntoViewIfNeeded();
    const box = (await gift.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(reveal.getByRole("heading", {name: "Keep holding"})).toBeVisible();
    await expect.poll(() => reveal.locator(".fge-kr[data-gone='true']").count()).toBeGreaterThan(0);
    await page.mouse.up();
    const pulled = await reveal.locator(".fge-kr[data-gone='true']").count();
    expect(pulled).toBeGreaterThan(0);
    expect(pulled).toBeLessThan(16);
    await expect(reveal.getByRole("progressbar", {name: "Unravelling"})).not.toHaveAttribute("aria-valuenow", "0");
    await page.waitForTimeout(300);
    expect(await reveal.locator(".fge-kr[data-gone='true']").count()).toBe(pulled);
    await page.mouse.down();
    await expect(reveal.locator("[data-reveal]")).toHaveAttribute("data-reveal", /watching|revealed/, {timeout: 4000});
    await page.mouse.up();
    await expect(reveal.locator("[data-reveal]")).toHaveAttribute("data-reveal", "revealed", {timeout: 5000});
    await expect(reveal.getByRole("progressbar", {name: "Unravelling"})).toHaveAttribute("aria-valuenow", "100");
    await expect(reveal.getByRole("button", {name: "See Beto's list"})).toBeVisible();
  });

  test("the reveal has a tap path and works from the keyboard", async ({page}) => {
    await open(page);
    const reveal = page.locator("[data-demo='reveal']");
    await reveal.getByRole("button", {name: "Or tap here to open it"}).click();
    await expect(reveal.locator("[data-reveal]")).toHaveAttribute("data-reveal", "revealed", {timeout: 5000});

    await page.getByRole("button", {name: "Wrap the gift again"}).click();
    const gift = reveal.getByRole("button", {name: /The knitted gift/});
    await gift.focus();
    await page.keyboard.down("Space");
    await expect(reveal.getByRole("progressbar", {name: "Unravelling"})).toHaveAttribute("aria-valuenow", "100", {timeout: 4000});
    await page.keyboard.up("Space");
    await expect(reveal.locator("[data-reveal]")).toHaveAttribute("data-reveal", "revealed", {timeout: 5000});
  });

  test("sheets close from Escape, the scrim, the close disc and a drag", async ({page}) => {
    await open(page);
    const add = page.getByRole("button", {name: "Add something"});
    const sheet = page.getByRole("dialog", {name: "Add something"});

    await add.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", {name: "Close"})).toBeFocused();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await add.click();
    await expect(sheet).toBeVisible();
    await page.mouse.click(195, 40);
    await expect(sheet).toBeHidden();

    await add.click();
    await sheet.getByRole("button", {name: "Close"}).click();
    await expect(sheet).toBeHidden();

    await add.click();
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(500);
    const grabber = (await sheet.locator("[data-grabber]").boundingBox())!;
    await page.mouse.move(grabber.x + grabber.width / 2, grabber.y + grabber.height / 2);
    await page.mouse.down();
    await page.mouse.move(grabber.x + grabber.width / 2, grabber.y + 260, {steps: 12});
    await page.mouse.up();
    await expect(sheet).toBeHidden();
  });

  test("a toast offers Undo, and a claim dyes the card and hangs the tag", async ({page}) => {
    await open(page);
    await page.getByRole("button", {name: "Toast with Undo"}).click();
    const status = page.getByRole("status").filter({hasText: "Took off the crosswords"});
    await expect(status).toBeVisible();
    await status.getByRole("button", {name: "Undo"}).click();
    await expect(page.getByRole("status").filter({hasText: "Back on your list"})).toBeVisible();

    const claim = page.locator("[data-claimed]");
    await claim.getByRole("button", {name: "I'm getting this"}).click();
    await expect(claim).toHaveAttribute("data-claimed", "true");
    await expect(claim.locator("[data-claim-tag]")).toHaveCSS("opacity", "1", {timeout: 3000});
    await page.getByRole("status").filter({hasText: "Only you know it was you"}).getByRole("button", {name: "Undo"}).click();
    await expect(claim).toHaveAttribute("data-claimed", "false");
  });

  test("a refused PIN says why, and a good one is made", async ({page}) => {
    await open(page);
    const pin = page.locator("#pin");
    for (const digit of "2580") await pin.getByRole("button", {name: digit, exact: true}).click();
    await expect(pin.getByRole("alert")).toContainText("That one is easy to guess");
    for (const digit of "1958") await pin.getByRole("button", {name: digit, exact: true}).click();
    await expect(pin.getByText("PIN made")).toBeVisible();
  });

  test("pages push and go back, and the tab bar moves between tabs", async ({page}) => {
    await open(page);
    await page.getByRole("link", {name: "Open a pushed page"}).click();
    await expect(page).toHaveURL(/\/dev\/design\/push$/);
    await expect(page.getByRole("heading", {name: "A pushed page"})).toBeVisible();
    await expect(page).toHaveTitle("A pushed page · Design system");
    expect(await axe(page)).toEqual([]);
    await page.getByRole("link", {name: "Back to Design system"}).click();
    await expect(page).toHaveURL(/\/dev\/design$/);

    const tabs = page.getByRole("navigation", {name: "Tabs", exact: true});
    await tabs.getByRole("link", {name: "Family"}).click();
    await expect(page).toHaveURL(/tab=family/);
    await expect(tabs.getByRole("link", {name: "Family"})).toHaveAttribute("aria-current", "page");
  });

  test("a cancelled edge swipe past the back threshold settles without navigating", async ({page}) => {
    await page.goto("/dev/design/push");
    const surface = page.locator("[data-edge-swipe]");
    await expect(page.getByRole("heading", {name: "A pushed page"})).toBeVisible();
    const box = (await surface.boundingBox())!;
    const pointer = await surface.evaluateHandle((element) => {
      const captured = {id: null as number | null};
      element.addEventListener("pointerdown", (event) => {
        captured.id = (event as PointerEvent).pointerId;
      }, {once: true});
      return captured;
    });
    await page.mouse.move(box.x + 5, 400);
    await page.mouse.down();
    const pointerId = await pointer.evaluate(({id}) => id);
    expect(pointerId).not.toBeNull();
    await page.mouse.move(box.x + 175, 400, {steps: 10});
    await expect(surface).toHaveCSS("transform", "matrix(1, 0, 0, 1, 170, 0)");
    await surface.dispatchEvent("pointercancel", {pointerId});
    await page.mouse.up();
    await expect(surface).toHaveCSS("transform", "none");
    await expect(surface.locator("..").locator(":scope > [aria-hidden='true']")).toBeHidden();
    await expect(page).toHaveURL(/\/dev\/design\/push$/);
  });

  test("short slow swipes settle, and releasing past the threshold goes back", async ({page}) => {
    await page.goto("/dev/design/push");
    const surface = page.locator("[data-edge-swipe]");
    await expect(page.getByRole("heading", {name: "A pushed page"})).toBeVisible();
    const box = (await surface.boundingBox())!;
    await page.mouse.move(box.x + 5, 400);
    await page.mouse.down();
    await page.mouse.move(box.x + 65, 400, {steps: 8});
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect(surface).toHaveCSS("transform", "none");
    await expect(page).toHaveURL(/\/dev\/design\/push$/);

    await page.mouse.move(box.x + 5, 400);
    await page.mouse.down();
    await page.mouse.move(box.x + 175, 400, {steps: 10});
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect(page).toHaveURL(/\/dev\/design$/);
    await expect(page.getByRole("heading", {level: 1, name: "The design system"})).toBeVisible();
  });

  // Each width gets a fresh page: never resize while the previous navigation is still painting.
  for (const width of [195, 300, 320, 390, 412]) {
    test(`long recipient names fit the pass and its open control works at ${width}px`, async ({page}, info) => {
      await page.emulateMedia({reducedMotion: "reduce"});
      await page.setViewportSize({width, height: 844});
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const pass = page.locator("[data-pass]").filter({hasText: "WILHELMINA"});
      await pass.scrollIntoViewIfNeeded();
      const layout = await pass.evaluate((element) => {
        const card = element.getBoundingClientRect();
        const name = element.querySelector("[data-stitched] > svg")!.getBoundingClientRect();
        const disc = element.querySelector(".size-12")!.getBoundingClientRect();
        const rect = (box: DOMRect) => ({left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width});
        return {card: rect(card), name: rect(name), disc: rect(disc),
          viewport: document.documentElement.clientWidth, width: element.clientWidth, content: element.scrollWidth};
      });
      await info.attach(`pass-layout-${width}`, {body: JSON.stringify(layout, null, 2), contentType: "application/json"});
      await pass.screenshot({path: info.outputPath(`long-name-pass-${width}.png`)});
      expect(layout.content).toBeLessThanOrEqual(layout.width);
      expect(layout.card.left).toBeGreaterThanOrEqual(0);
      expect(layout.card.right).toBeLessThanOrEqual(layout.viewport);
      expect(layout.name.left).toBeGreaterThanOrEqual(layout.card.left);
      expect(layout.name.right).toBeLessThanOrEqual(layout.card.right);
      expect(layout.disc.width).toBe(48);
      expect(layout.disc.right).toBeLessThanOrEqual(layout.card.right);
      if (width >= 300) expect(layout.name.right).toBeLessThan(layout.disc.left);
      else expect(layout.name.bottom).toBeLessThanOrEqual(layout.disc.top);
      // Use the visible chevron, rather than forcing a click through an overlapping name.
      await pass.locator(".size-12").tap();
      await page.waitForURL(/\/dev\/design\/push$/);
      await expect(page.getByRole("heading", {name: "A pushed page"})).toBeVisible();
    });
  }

  for (const width of [320, 390]) {
    test(`keeps the gallery within a ${width}px phone viewport`, async ({page}) => {
      await page.setViewportSize({width, height: 844});
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const viewport = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      expect(viewport.content).toBeLessThanOrEqual(viewport.width);

      // Check the components too: clipping an overflowing child must not hide a regression.
      const overflow = await page.locator(
        "[data-countdown], [data-claimed], [data-item], [data-budget], [data-pass], #inputs fieldset, [data-step-bar], #steps button",
      ).evaluateAll((elements) => elements
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => ({text: element.textContent, width: element.clientWidth, content: element.scrollWidth})));
      expect(overflow).toEqual([]);

      const inputs = page.locator("#inputs");
      await inputs.getByText("2XL", {exact: true}).click();
      await expect(inputs.getByRole("radio", {name: "2XL", exact: true})).toBeChecked();
      const claim = page.locator("[data-claimed]");
      await claim.getByRole("button", {name: "I'm getting this"}).click();
      await expect(claim).toHaveAttribute("data-claimed", "true");
      await claim.getByRole("button", {name: "Undo", exact: true}).click();
      await expect(claim).toHaveAttribute("data-claimed", "false");
    });
  }
});
