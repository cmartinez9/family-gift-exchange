import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {expect, test, type Page} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {enterInvite} from "../helpers/start-family";

// Starting a family on a phone: each step is one screen. The form is never a card cut off under a bar of
// buttons, and nothing scrolls where it fits. Safari's floating toolbar is the viewport shortened by 84px.
// The keyboard is modelled as iOS has it: it shrinks only the visual viewport, so the layout viewport, and
// 100dvh with it, keep the phone's height, and `keyboard` is how much of the page stays visible above the keys.
// While a field is typed into, the page ends under the main button, with no empty ground below it, and where the
// step fits, the whole page, the field and the button sit above the keyboard, so there is nothing to pan to and
// the title cannot be dragged under the clock. The browser here has no iPhone keyboard, safe areas or
// visual-viewport panning, so a real iPhone must still confirm, in Safari and from the home screen, that with a
// field focused a drag up shows no red under the button and does not move the title under the clock.
// Screens are saved to E2E_EVIDENCE_DIR (default test-results/start-fit/).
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

/** Where the form card, the main button and the page's end sit. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector("main form .fge-card")!.getBoundingClientRect();
    const button = [...document.querySelectorAll<HTMLButtonElement>("[data-actions] button")].find((b) => b.type === "submit")!;
    const actions = document.querySelector("main [data-actions]")!.getBoundingClientRect();
    const field = document.activeElement instanceof HTMLInputElement ? document.activeElement.getBoundingClientRect() : null;
    const page = document.documentElement.scrollHeight;
    const end = document.body.getBoundingClientRect().bottom + scrollY;
    return {
      cardBottom: card.bottom, buttonTop: button.getBoundingClientRect().top, buttonBottom: button.getBoundingClientRect().bottom,
      fieldTop: field?.top ?? null, fieldBottom: field?.bottom ?? null,
      end, below: end - (actions.bottom + scrollY),
      overflow: page - innerHeight, height: innerHeight,
      scrollers: [...document.querySelectorAll("main *")].filter((element) => {
        const style = getComputedStyle(element);
        return /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
      }).length,
    };
  });
}

for (const locale of ["en", "es"] as const) {
  const t = locale === "en" ? en : es;
  for (const phone of phones) {
    test(`${locale}: each step of starting a family fits the ${phone.name}`, async ({page, browserName}) => {
      await page.setViewportSize(phone.viewport);
      await page.goto(`/${locale}/start`);
      const slug = `${locale}-${phone.viewport.width}x${phone.viewport.height}`;
      const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);

      const check = async (step: string, field: ReturnType<Page["getByLabel"]>) => {
        await expect(field).toBeVisible();
        const resting = await layout(page);
        expect(resting.scrollers, "nothing scrolls inside a box").toBe(0);
        expect(resting.cardBottom, "the buttons never cover the form").toBeLessThanOrEqual(resting.buttonTop);
        if (phone.fits) expect(resting.overflow, "a screen that fits does not scroll").toBeLessThanOrEqual(1);
        await save(page, `${slug}-${step}`);

        // the keyboard, as on iOS: the layout viewport keeps its height and only the top `keyboard` pixels show
        await field.focus();
        const typing = await layout(page);
        if (coarse) {
          expect(typing.below, "the page ends under the main button: no empty ground below it to pan to").toBeLessThanOrEqual(1);
          expect(typing.fieldBottom!, "the field being typed into stays above the keyboard").toBeLessThanOrEqual(phone.keyboard);
          if (phone.fits) {
            expect(typing.buttonBottom, `${browserName}: the main button stays above the keyboard`).toBeLessThanOrEqual(phone.keyboard);
            expect(typing.end, "the whole page sits above the keyboard, so the title cannot be dragged under the clock")
              .toBeLessThanOrEqual(phone.keyboard);
          }
        }
        expect(typing.scrollers, "nothing scrolls inside a box").toBe(0);
        await save(page, `${slug}-${step}-keyboard`, {width: phone.viewport.width, height: phone.keyboard});
        await field.blur();
      };

      await check("code", page.getByLabel(t.auth.organizerInvite, {exact: true}));
      await enterInvite(page, undefined, locale);
      await expect(page.getByRole("heading", {name: t.auth.familyStepTitle, exact: true})).toBeVisible();
      await page.getByLabel(t.auth.familyName, {exact: true}).fill("The Juniper family");
      await check("names", page.getByLabel(t.auth.yourName, {exact: true}));
      // Go back keeps what was typed
      await page.getByRole("button", {name: t.auth.back, exact: true}).click();
      await expect(page.getByLabel(t.auth.organizerInvite, {exact: true})).not.toHaveValue("");
    });
  }
}
