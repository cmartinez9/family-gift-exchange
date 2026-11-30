import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {expect, test, type Page} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {enterInvite} from "../helpers/start-family";

// Starting a family on a phone: steps fit without buttons covering the card. The keyboard model leaves
// the layout viewport and 100dvh unchanged, overrides visualViewport.height, and dispatches its resize and
// scroll events. It checks root scroll extent, attempted root scrolling, field/button visibility and cleanup.
// CSSOM floors root scrollHeight at the layout viewport height, so that assertion accounts for the floor;
// the visual-height root bounds, overflow lock and attempted scrolling are checked separately.
// This browser has no iPhone keyboard, safe areas or native visual-viewport panning. A real iPhone must still
// confirm, in Safari and from the home screen, that dragging while typing keeps the title clear of the clock,
// shows no empty red below the button, and keeps the focused field and Continue visible through keyboard
// opening, closing and switching fields. Screens are saved to E2E_EVIDENCE_DIR (default test-results/start-fit/).
const phones = [
  {name: "iPhone 17 Pro in Safari", viewport: {width: 402, height: 790}, keyboard: 443, fits: true},
  {name: "iPhone 17 Pro from the home screen", viewport: {width: 402, height: 874}, keyboard: 493, fits: true},
  {name: "iPhone SE from the home screen", viewport: {width: 375, height: 667}, keyboard: 407, fits: true},
  {name: "iPhone SE in Safari", viewport: {width: 375, height: 583}, keyboard: 363, fits: false},
  {name: "iPhone 17 Pro Max in Safari", viewport: {width: 440, height: 872}, keyboard: 515, fits: true},
] as const;

test.use({isMobile: true, hasTouch: true, reducedMotion: "reduce"});

async function save(page: Page, name: string, visible?: {width: number; height: number}) {
  const folder = join(process.env.E2E_EVIDENCE_DIR ?? join(process.cwd(), "test-results", "start-fit"), test.info().project.name);
  mkdirSync(folder, {recursive: true});
  await page.screenshot({path: join(folder, `${name}.png`), clip: visible && {x: 0, y: 0, ...visible}});
}

async function visualHeight(page: Page, height: number, event = "resize") {
  await page.evaluate(({height, event}) => {
    Object.defineProperty(window.visualViewport!, "height", {configurable: true, value: height});
    window.visualViewport!.dispatchEvent(new Event(event));
  }, {height, event});
}

async function layout(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector("main form .fge-card")!.getBoundingClientRect();
    const button = [...document.querySelectorAll<HTMLButtonElement>("[data-actions] button")].find((b) => b.type === "submit")!;
    const field = document.activeElement instanceof HTMLInputElement ? document.activeElement.getBoundingClientRect() : null;
    const root = document.documentElement;
    return {
      cardBottom: card.bottom, buttonTop: button.getBoundingClientRect().top, buttonBottom: button.getBoundingClientRect().bottom,
      fieldTop: field?.top ?? null, fieldBottom: field?.bottom ?? null,
      scrollHeight: root.scrollHeight, rootHeight: root.getBoundingClientRect().height,
      overflow: root.scrollHeight - innerHeight, height: innerHeight, scrollY,
      locked: getComputedStyle(root).overflowY === "hidden",
      scrollers: [...document.querySelectorAll("main *")].filter((element) => {
        const style = getComputedStyle(element);
        return /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
      }).length,
    };
  });
}

async function restored(page: Page) {
  await expect(page.locator("html")).not.toHaveAttribute("data-fit-viewport");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--fit-viewport-height"))).toBe("");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).not.toBe("hidden");
}

for (const locale of ["en", "es"] as const) {
  const t = locale === "en" ? en : es;
  for (const phone of phones) {
    test(`${locale}: each step of starting a family fits the ${phone.name}`, async ({page}) => {
      await page.setViewportSize(phone.viewport);
      await page.goto(`/${locale}/start`);
      const slug = `${locale}-${phone.viewport.width}x${phone.viewport.height}`;

      const check = async (step: string, field: ReturnType<Page["getByLabel"]>) => {
        await expect(field).toBeVisible();
        const resting = await layout(page);
        expect(resting.scrollers, "nothing scrolls inside a box at rest").toBe(0);
        expect(resting.cardBottom, "the buttons never cover the form").toBeLessThanOrEqual(resting.buttonTop);
        if (phone.fits) expect(resting.overflow, "a screen that fits does not scroll").toBeLessThanOrEqual(1);
        await save(page, `${slug}-${step}`);

        await field.focus();
        await expect(page.locator("html")).toHaveAttribute("data-fit-viewport", "");
        await visualHeight(page, phone.keyboard);
        const checkTyping = async (height: number) => {
          const typing = await layout(page);
          expect(typing.height, "the layout viewport stays unchanged while the keyboard opens").toBe(phone.viewport.height);
          expect(typing.locked, "the root cannot scroll while typing").toBe(true);
          expect(typing.rootHeight, "the page follows the visual viewport").toBeCloseTo(height, 0);
          expect(typing.scrollHeight, "the root has no extent beyond the visible height or CSSOM's layout-viewport floor")
            .toBeLessThanOrEqual(Math.max(height, typing.height) + 1);
          expect(typing.scrollY, "the page stays at the top").toBe(0);
          expect(typing.fieldTop!, "the focused field stays inside the content area").toBeGreaterThanOrEqual(0);
          expect(typing.fieldBottom!, "the focused field stays clear of Continue").toBeLessThanOrEqual(typing.buttonTop);
          expect(typing.buttonBottom, "Continue stays above the keyboard").toBeLessThanOrEqual(height);
          if (phone.fits) expect(typing.scrollers, "content that fits needs no inner scrolling").toBe(0);
        };
        await checkTyping(phone.keyboard);
        if (step === "names") {
          await page.getByLabel(t.auth.familyName, {exact: true}).focus();
          await checkTyping(phone.keyboard);
          await field.focus();
          await checkTyping(phone.keyboard);
        }
        await page.evaluate(() => window.scrollTo(0, 200));
        await checkTyping(phone.keyboard);
        await visualHeight(page, phone.keyboard + 12, "scroll");
        await checkTyping(phone.keyboard + 12);
        await save(page, `${slug}-${step}-keyboard`, {width: phone.viewport.width, height: phone.keyboard});

        await visualHeight(page, phone.viewport.height);
        await expect(field).toBeFocused();
        await restored(page);
        await field.blur();
        await field.focus();
        await visualHeight(page, phone.keyboard);
        await field.blur();
        await restored(page);
        await visualHeight(page, phone.viewport.height);
      };

      await check("code", page.getByLabel(t.auth.organizerInvite, {exact: true}));
      await enterInvite(page, undefined, locale);
      await expect(page.getByRole("heading", {name: t.auth.familyStepTitle, exact: true})).toBeVisible();
      await page.getByLabel(t.auth.familyName, {exact: true}).fill("The Juniper family");
      await page.getByLabel(t.auth.familyName, {exact: true}).blur();
      await check("names", page.getByLabel(t.auth.yourName, {exact: true}));
      await page.getByRole("button", {name: t.auth.back, exact: true}).click();
      await expect(page.getByLabel(t.auth.organizerInvite, {exact: true})).not.toHaveValue("");
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await page.getByLabel(t.auth.yourName, {exact: true}).fill("Juniper");
      await visualHeight(page, phone.keyboard);
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await expect(page.getByRole("heading", {name: t.getIn.pin.makeTitle, exact: true})).toBeVisible();
      await restored(page);
    });
  }
}
