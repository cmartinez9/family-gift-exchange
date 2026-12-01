import {randomUUID} from "node:crypto";
import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {and, eq, inArray} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase} from "../../src/server/db/database";
import {personalKeys} from "../../src/server/auth/schema";
import {families, people} from "../../src/server/db/schema";
import {settled} from "../helpers/pin-pad";
import {startFamily} from "../helpers/start-family";

const names = ["Cedarfox", "Moonfinch", "Amberpine", "Silverfern"];
const database = () => connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);

/** A new family through setup's first four steps, drawn, and on to step 5, Send keys. */
async function atSendKeys(page: Page, roster = names, giftDay?: string) {
  const familyId = await startFamily(page, {familyName: `Keys ${randomUUID().slice(0, 8)}`, name: roster[0], pin: "4268"});
  await page.getByRole("link", {name: "Not now"}).click();
  await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
  const exchangeId = page.url().match(/exchanges\/([^/]+)/)![1];
  await page.getByLabel("Exchange name", {exact: true}).fill("Winter keys");
  if (giftDay) await page.getByLabel(en.draw.giftDay, {exact: true}).fill(giftDay);
  await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
  await page.getByLabel(en.draw.setup.addName, {exact: true}).fill(roster.slice(1).join(", "));
  await page.getByRole("button", {name: en.draw.setup.add, exact: true}).click();
  await expect(page.getByRole("checkbox", {name: roster.at(-1)!, exact: true})).toBeChecked();
  await page.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
  await page.getByRole("link", {name: en.draw.setup.nextDraw, exact: true}).click();
  await page.getByRole("button", {name: en.draw.drawNames, exact: true}).click();
  await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toBeVisible();
  await page.getByRole("link", {name: en.draw.setup.nextKeys, exact: true}).click();
  await expect(page.getByRole("heading", {level: 1, name: en.auth.sendKeys})).toBeVisible();
  return {familyId, exchangeId};
}

async function cleanup(familyId: string) {
  const db = database();
  try { await db.db.delete(families).where(eq(families.id, familyId)); }
  finally { await db.close(); }
}

async function capture(page: Page, info: TestInfo, name: string) {
  await settled(page);
  await expect(page.locator("[data-toast-host] [data-show='true']")).toHaveCount(0);
  await page.screenshot({path: info.outputPath(`${name}.png`), fullPage: true, scale: "css"});
}

const row = (page: Page, name: string) => page.getByRole("listitem").filter({has: page.getByRole("heading", {name, exact: true})});
const backTo = (page: Page, t: typeof en, parent: string) =>
  page.locator("[data-back-row]").getByRole("link", {name: `${t.ui.back} ${parent}`, exact: true});

test("Send keys always leads on into the app, and Home keeps the keys still to send", async ({page}, info) => {
  const family = await atSendKeys(page);
  try {
    // the last setup step: its step bar, a way back to the step before, and a way on with nothing sent
    await expect(page.getByText(en.draw.setup.progress.replace("{step}", "5").replace("{total}", "5"))).toBeVisible();
    await expect(backTo(page, en, en.draw.setup.sealedTitle)).toBeVisible();
    await expect(page.getByText(en.draw.keys.laterHint, {exact: true})).toBeVisible();
    const tell = page.getByRole("link", {name: en.draw.keys.tellFamily, exact: true});
    const onward = page.getByRole("link", {name: en.draw.keys.finishLater, exact: true});
    await expect(tell).toBeVisible();
    await expect(onward).toBeVisible();
    // the way on is the one main action, under the alternative, at the bottom
    expect((await onward.boundingBox())!.y).toBeGreaterThan((await tell.boundingBox())!.y);
    await capture(page, info, "step-5-nothing-sent");

    // a sent row reads Sent, with Send again, and no Send or open message beside it
    const first = row(page, names[1]);
    await first.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
    await expect(first.getByText(en.draw.keys.yourMessage, {exact: true})).toBeVisible();
    await expect(first.getByRole("button", {name: en.auth.prepareKey, exact: true})).toHaveCount(0);
    await first.getByRole("button", {name: en.auth.markSent, exact: true}).click();
    await expect(first.getByText(en.auth.feedback.sent, {exact: true})).toBeVisible();
    await expect(first.getByText(en.draw.keys.yourMessage, {exact: true})).toHaveCount(0);
    await expect(first.getByRole("button", {name: en.auth.prepareKey, exact: true})).toHaveCount(0);
    await expect(first.getByRole("button", {name: en.draw.keys.sendAgain, exact: true})).toBeVisible();
    await capture(page, info, "step-5-one-sent");

    // leaving with keys still to send: Home's gold card brings the organizer back
    await onward.click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.getByRole("heading", {name: "2 keys aren’t sent yet", exact: true})).toBeVisible();
    await capture(page, info, "home-keys-card");
    await page.getByRole("link", {name: en.homeScreen.keysButton, exact: true}).click();
    await expect(page.getByRole("heading", {level: 1, name: en.auth.sendKeys})).toBeVisible();
    await expect(row(page, names[1]).getByRole("button", {name: en.draw.keys.sendAgain, exact: true})).toBeVisible();
    // back from a revisit names Home, where the organizer came from
    await backTo(page, en, en.ui.tabs.home).click();
    await expect(page.getByRole("heading", {name: "2 keys aren’t sent yet", exact: true})).toBeVisible();

    // every key sent: the way on says Done, and Home has nothing left to ask
    await page.getByRole("link", {name: en.homeScreen.keysButton, exact: true}).click();
    for (const name of names.slice(2)) {
      const next = row(page, name);
      await next.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
      await next.getByRole("button", {name: en.auth.markSent, exact: true}).click();
      await expect(next.getByRole("button", {name: en.draw.keys.sendAgain, exact: true})).toBeVisible();
    }
    const done = page.getByRole("link", {name: en.draw.keys.done, exact: true});
    await expect(done).toBeVisible();
    await expect(page.getByText(en.draw.keys.laterHint, {exact: true})).toHaveCount(0);
    await capture(page, info, "step-5-all-sent");
    await done.click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.getByText(en.homeScreen.keysLead, {exact: true})).toHaveCount(0);

    // in Spanish the same way on, and Home's card, with one key back to send after a lapse
    const db = database();
    try {
      const lapsed = db.db.select({id: people.id}).from(people).where(and(eq(people.familyId, family.familyId), eq(people.displayName, names[3])));
      await db.db.update(personalKeys).set({expiresAt: new Date(Date.now() - 60_000)})
        .where(and(eq(personalKeys.familyId, family.familyId), inArray(personalKeys.personId, lapsed)));
    } finally { await db.close(); }
    await page.goto("/es");
    await expect(page.getByRole("heading", {name: `Falta enviar la llave de ${names[3]}`, exact: true})).toBeVisible();
    await page.getByRole("link", {name: es.homeScreen.keysButton, exact: true}).click();
    await expect(page.getByRole("link", {name: es.draw.keys.finishLater, exact: true})).toBeVisible();
    await expect(page.getByRole("link", {name: es.draw.keys.tellFamily, exact: true})).toBeVisible();
    await capture(page, info, "es-send-keys-one-left");
  } finally { await cleanup(family.familyId); }
});

test("back and the edge swipe from setup's Send keys return to names drawn, inside the app", async ({page}) => {
  const family = await atSendKeys(page);
  try {
    // a reload forgets the trail: back still goes to the step before, not out to the link the organizer came in by
    await page.reload();
    await backTo(page, en, en.draw.setup.sealedTitle).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toBeVisible();
    await page.getByRole("link", {name: en.draw.setup.nextKeys, exact: true}).click();
    await expect(page.getByRole("heading", {level: 1, name: en.auth.sendKeys})).toBeVisible();
    await page.reload();
    const box = await page.locator("[data-edge-swipe]").boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 5, box!.y + 220);
    await page.mouse.down();
    await page.mouse.move(box!.x + 180, box!.y + 220, {steps: 12});
    await page.mouse.up();
    await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/en/exchanges/${family.exchangeId}/manage/draw$`));
  } finally { await cleanup(family.familyId); }
});

// Browser emulation reports zero safe-area insets. Supply the home-screen app's layout inputs,
// while exercising the real pages, dialogs, scrolling, focus, and server actions.
async function safeArea(page: Page, top: number, bottom: number) {
  await page.evaluate(({top, bottom}) => {
    document.documentElement.style.setProperty("--safe-top", `${top}px`);
    document.documentElement.style.setProperty("--safe-bottom", `${bottom}px`);
  }, {top, bottom});
}

const previewRoster = [...names, "Snowquill", "Starbloom", "Winterberry"];

async function viewportCapture(page: Page, info: TestInfo, name: string) {
  await settled(page);
  await expect(page.locator("[data-toast-host] [data-show='true']")).toHaveCount(0);
  return page.screenshot({path: info.outputPath(`${name}.png`), scale: "css"});
}

test("key previews protect their own status area when scrolled, reset on reopen, and keep all cards and actions", async ({page, browserName}, info) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.setViewportSize({width: 402, height: 874});
  const family = await atSendKeys(page, previewRoster);
  try {
    await safeArea(page, 62, 34);
    const print = page.getByRole("button", {name: en.draw.keys.printCards, exact: true});
    await print.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await print.click();
    const dialog = page.getByRole("dialog", {name: en.auth.sendKeys, exact: true});
    const edge = dialog.locator(".fge-status-edge");
    const fadeOpacity = () => dialog.evaluate((element) => {
      const ground = element.querySelector(".fge-status-edge");
      return ground ? Number(getComputedStyle(ground.querySelector(".fge-status-fade")!).opacity) : 0;
    });
    const printAll = dialog.getByRole("button", {name: "Print 6 cards", exact: true});
    await expect(printAll).toBeEnabled();
    await settled(page);
    // Preparing the batch refreshes the underlying page and removes its Finish later hint.
    const pageScroll = await page.evaluate(() => scrollY);
    await expect(dialog.getByRole("listitem")).toHaveCount(6);
    await expect(dialog.getByRole("img", {name: en.auth.keyQr})).toHaveCount(6);
    expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
    await expect.poll(fadeOpacity).toBe(0);
    await expect(edge).toHaveCSS("background-color", await dialog.evaluate(element => getComputedStyle(element).backgroundColor));
    const atRest = await viewportCapture(page, info, "print-preview-at-rest-402");
    // Use this browser's rendered ground as the reference, excluding its scrollbar chrome.
    const statusArea = {left: 0, top: 0, width: await dialog.evaluate((element) => element.clientWidth), height: 62};
    const statusPixels = (screenshot: Buffer) => sharp(screenshot).extract(statusArea).removeAlpha().raw().toBuffer();

    await dialog.evaluate((element) => element.scrollTo(0, 350));
    const scrolled = await viewportCapture(page, info, "print-preview-scrolled-402");
    // Assert the rendered pixels, not just the presence of the protection element: no card, QR,
    // or text may paint in the 62px reserved for the clock.
    expect((await statusPixels(scrolled)).equals(await statusPixels(atRest)), "status ground stays unchanged as cards scroll").toBe(true);
    await expect.poll(fadeOpacity).toBe(1);
    expect(await edge.boundingBox()).toMatchObject({y: 0, height: 62});
    expect(await page.evaluate(() => scrollY)).toBe(pageScroll);
    // Focus moving back up the modal returns above its solid status ground.
    await printAll.focus();
    // Safari's Option+Tab traverses all controls even when ordinary Tab skips buttons.
    await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
    const back = dialog.getByRole("button", {name: en.auth.sendKeys, exact: true});
    await expect(back).toBeFocused();
    expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(62);
    await expect.poll(fadeOpacity).toBe(0);
    await page.keyboard.press("Escape");
    await expect(print).toBeFocused();
    await print.click();
    await expect.poll(fadeOpacity).toBe(0);
    expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
    await page.keyboard.press("Escape");

    // A small phone makes the QR preview scroll too. Its fade follows that dialog with normal motion.
    await page.setViewportSize({width: 320, height: 568});
    await safeArea(page, 20, 0);
    await page.emulateMedia({reducedMotion: "no-preference"});
    const qr = page.getByRole("button", {name: en.auth.showQr, exact: true});
    await qr.click();
    await expect(dialog.getByRole("img", {name: en.auth.keyQr})).toBeVisible();
    await expect.poll(fadeOpacity).toBe(0);
    await dialog.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    expect(await dialog.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect.poll(fadeOpacity).toBe(1);
    expect(await edge.boundingBox()).toMatchObject({y: 0, height: 20});
    await viewportCapture(page, info, "qr-preview-scrolled-320");
    await dialog.evaluate((element) => element.scrollTo(0, 0));
    await expect.poll(fadeOpacity).toBe(0);
    await page.keyboard.press("Escape");
    await expect(qr).toBeFocused();

    // Giving out printed cards removes Home's reminder, without marking chat messages sent.
    await page.goto("/en");
    await expect(page.getByText(en.homeScreen.keysLead, {exact: true})).toHaveCount(0);
    await page.goto("/en/family/keys");
    await expect(page.getByRole("link", {name: en.draw.keys.done, exact: true})).toBeVisible();
    for (const name of previewRoster.slice(1)) {
      await expect(row(page, name).getByText(en.draw.keys.notSentYet, {exact: true})).toBeVisible();
    }
  } finally { await cleanup(family.familyId); }
});

test("real tab pages keep crisp first rows, clear the old dock, and reveal keyboard focus below the status ground", async ({page, browserName}, info) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.setViewportSize({width: 402, height: 874});
  const giftDay = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
  const family = await atSendKeys(page, previewRoster, giftDay);
  try {
    await page.getByRole("link", {name: en.draw.keys.finishLater, exact: true}).click();
    await expect(page).toHaveURL(/\/en$/);
    await page.getByRole("link", {name: en.draw.reveal, exact: true}).click();
    await page.getByRole("button", {name: /^The knitted gift/}).click();
    await page.getByRole("button", {name: /^See .+’s page$/}).click();
    await expect(page.locator("main[data-ground='pine']")).toBeVisible();
    await page.goto("/en");
    await safeArea(page, 62, 34);
    const edge = page.locator(".fge-status-edge");
    const fadeOpacity = () => edge.evaluate((element) => Number(getComputedStyle(element.querySelector(".fge-status-fade")!).opacity));
    const tabs = page.getByRole("navigation", {name: en.ui.tabs.label, exact: true});
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(fadeOpacity).toBe(0);
    await viewportCapture(page, info, "home-at-rest-402");
    const header = page.locator("[data-home-header]");
    const headerHeight = await header.evaluate((element) => element.getBoundingClientRect().height);
    const topPadding = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop));
    expect(topPadding).toBeGreaterThanOrEqual(62 + headerHeight - 1);
    const homeOverflows = await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      return document.documentElement.scrollHeight > innerHeight;
    });
    // A short recipient name can make Home fit without scrolling; its fade then stays off.
    await expect.poll(fadeOpacity).toBe(homeOverflows ? 1 : 0);
    expect(await page.locator("main").evaluate((element) => element.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual((await tabs.boundingBox())!.y + 1);
    await viewportCapture(page, info, "home-bottom-clearance-402");

    for (const name of [en.ui.tabs.family, en.ui.tabs.list]) {
      await tabs.getByRole("link", {name, exact: true}).click();
      await expect(page.getByRole("heading", {level: 1, name, exact: true})).toBeVisible();
      if (name === en.ui.tabs.list) {
        await page.getByRole("link", {name: en.lists.enterYourself, exact: true}).click();
        await page.getByLabel(en.lists.title).fill("A comfortable winter reading chair");
        await page.getByRole("textbox", {name: en.lists.note, exact: true}).fill(
          "A tall card for the last item: a soft cushion, a warm throw, and enough room for a book. ".repeat(6));
        await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
        await expect(page.getByRole("article", {name: "A comfortable winter reading chair", exact: true})).toBeVisible();
      }
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(fadeOpacity).toBe(0);
      await viewportCapture(page, info, `${name === en.ui.tabs.family ? "family" : "my-list"}-at-rest-402`);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(fadeOpacity).toBe(1);
      const bar = (await tabs.boundingBox())!;
      expect(bar).toMatchObject({x: 16, height: 72});
      expect(874 - bar.y - bar.height).toBe(60);
      expect(await page.locator("main").evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(bar.y + 1);
      await viewportCapture(page, info, `${name === en.ui.tabs.family ? "family" : "my-list"}-bottom-clearance-402`);
      if (name === en.ui.tabs.family) {
        const budget = page.getByRole("button", {name: en.lists.saveBudget, exact: true});
        expect((await budget.boundingBox())!.y + (await budget.boundingBox())!.height).toBeLessThan(bar.y);
        await budget.focus();
        for (let step = 0; step < 7; step++) {
          await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
          // Native keyboard focus scrolling can finish after the key event has been acknowledged.
          await expect.poll(() => page.evaluate(() => document.activeElement!.getBoundingClientRect().top -
            (scrollY > 0 ? 77 : 62))).toBeGreaterThanOrEqual(0);
          const focused = await page.evaluate(() => ({
            tag: document.activeElement!.tagName, top: document.activeElement!.getBoundingClientRect().top, scroll: scrollY,
          }));
          expect(focused.tag).not.toBe("BODY");
          expect(focused.top).toBeGreaterThanOrEqual(focused.scroll > 0 ? 77 : 62);
        }
        await viewportCapture(page, info, "family-keyboard-focus-402");
      }
    }
    // A browser with no safe-area inset adds no top obstruction.
    await safeArea(page, 0, 0);
    expect((await edge.boundingBox())!.height).toBe(0);
    expect(await edge.evaluate((element) => parseFloat(getComputedStyle(element.querySelector(".fge-status-fade")!).height))).toBe(0);

    // The private person's page dyes both the status ground and the document pine.
    await page.goto(`/en/exchanges/${family.exchangeId}`);
    await safeArea(page, 62, 34);
    const privatePage = page.locator("main[data-ground='pine']");
    await expect(privatePage).toBeVisible();
    const ground = await privatePage.evaluate(element => getComputedStyle(element).backgroundColor);
    await expect(edge).toHaveCSS("background-color", ground);
    await expect(page.locator("html")).toHaveCSS("background-color", ground);
    await viewportCapture(page, info, "private-page-pine-status-ground-402");

    // A deep link into a standalone page uses the same clearance as keyboard focus on the tabs.
    await page.goto("/en/family/keys");
    await safeArea(page, 62, 34);
    const anchored = row(page, previewRoster[2]);
    const anchor = await anchored.getAttribute("id");
    await page.evaluate((id) => { location.hash = id!; }, anchor);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    expect((await anchored.boundingBox())!.y).toBeGreaterThanOrEqual(78);
    await viewportCapture(page, info, "send-keys-anchor-402");
  } finally { await cleanup(family.familyId); }
});
