import {randomUUID} from "node:crypto";
import {expect, test, type Locator, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import {connectDatabase} from "../../src/server/db/database";
import {families} from "../../src/server/db/schema";
import en from "../../messages/en.json" with {type: "json"};
import {expectHome, signInWithPin, signOut, typePin} from "../helpers/pin-pad";

test.use({viewport: {width: 390, height: 844}, reducedMotion: "reduce"});

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path: test.info().outputPath(`${name}.png`), fullPage: false});
}

async function rejectedSlots(page: Page, name: string) {
  const slots = page.locator(".fge-slot");
  await expect(slots).toHaveCount(4);
  for (const slot of await slots.all()) {
    await expect(slot).toHaveCSS("outline-style", "solid");
    await expect(slot).toHaveCSS("outline-color", "rgb(237, 180, 62)");
    await expect(slot).toHaveCSS("outline-width", "3px");
    await expect(slot).toHaveCSS("outline-offset", "-3px");
    await expect(slot).not.toHaveCSS("background-image", "none");
  }
  await capture(page, name);
}

async function neutralControl(control: Locator) {
  await expect(control).toHaveCSS("background-image", "none");
  await expect(control).toHaveCSS("background-color", "rgb(240, 227, 209)");
  await expect(control).toHaveCSS("color", "rgb(35, 23, 26)");
}

test("wool materials preserve readable organizer controls and rejected PIN feedback in both flows", async ({page, browser}) => {
  test.setTimeout(120_000);
  let familyId: string | undefined;
  const member = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
    reducedMotion: "reduce", ignoreHTTPSErrors: true});
  try {
    await page.goto("/en/start");
    await capture(page, "create-family-wool");
    await page.getByLabel(en.auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
    await page.getByLabel(en.auth.familyName).fill(`Sweater ${randomUUID().slice(0, 6)}`);
    await page.getByLabel(en.auth.yourName).fill("Robin");
    await page.getByLabel(en.auth.pin, {exact: true}).fill("4268");
    await page.getByLabel(en.auth.confirmPin).fill("4268");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator("body")).toHaveCSS("font-family", /familjen/i);
    await expect(page.locator("body")).toHaveCSS("font-weight", "400");
    expect(await page.evaluate(() => Array.from(document.fonts).some(font => /familjen/i.test(font.family) && font.status === "loaded"))).toBe(true);
    await expect(page.locator("h1")).toHaveCSS("font-weight", "700");
    await page.getByRole("button", {name: en.auth.createFamily, exact: true}).click();
    await page.getByRole("link", {name: en.auth.notNow, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
    familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
    const exchangeId = page.url().match(/exchanges\/([^/]+)/)![1];
    await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
    await page.getByLabel(en.draw.setup.addName, {exact: true}).fill("Marta, Beto, Ana");
    await page.getByRole("button", {name: en.draw.setup.add, exact: true}).click();
    await expect(page.getByRole("checkbox", {name: "Beto", exact: true})).toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Ana", exact: true})).toBeChecked();
    await page.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
    await page.getByRole("link", {name: en.draw.setup.nextDraw, exact: true}).click();
    await expect(page.getByRole("button", {name: en.draw.drawNames, exact: true})).toBeEnabled();
    await page.getByRole("button", {name: en.draw.drawNames, exact: true}).click();
    await page.getByRole("link", {name: en.draw.setup.nextKeys, exact: true}).click();
    const row = page.getByRole("listitem").filter({has: page.getByRole("heading", {name: "Marta", exact: true})});
    await row.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
    const message = row.getByText("Hi Marta! This is your private key", {exact: false});
    const keyUrl = (await message.innerText()).split(" ").at(-1)!;
    const memberPage = await member.newPage();
    await memberPage.goto(keyUrl);
    await memberPage.getByRole("button", {name: en.getIn.hello.yes, exact: true}).click();
    await typePin(memberPage, "1111");
    await expect(memberPage.getByRole("main").getByRole("alert")).toContainText(en.getIn.pin.easy);
    await rejectedSlots(memberPage, "make-pin-rejected-gold-ring");
    await typePin(memberPage, "5");
    await expect(memberPage.locator(".fge-slot[data-bad='true']")).toHaveCount(0);
    await typePin(memberPage, "281");
    await expect(memberPage.getByRole("heading", {name: en.getIn.pin.againTitle, exact: true})).toBeVisible();
    await typePin(memberPage, "5281");
    await memberPage.getByRole("link", {name: en.auth.notNow, exact: true}).click();
    await expect(memberPage.getByRole("heading", {name: en.draw.person.revealReady, exact: true})).toBeVisible();
    await capture(memberPage, "onboarding-wool");
    await memberPage.getByRole("button", {name: en.draw.person.revealTap, exact: true}).click();
    await expect(memberPage.locator("[data-reveal='revealed']")).toBeVisible();
    await capture(memberPage, "onboarding-reduced-motion-open");
    await signOut(memberPage);
    await signInWithPin(memberPage, familyId, "Marta", "9999");
    await expect(memberPage.getByRole("main").getByRole("alert")).toContainText(en.getIn.enter.wrong);
    await rejectedSlots(memberPage, "sign-in-rejected-gold-ring");
    await typePin(memberPage, "5");
    await expect(memberPage.locator(".fge-slot[data-bad='true']")).toHaveCount(0);
    await typePin(memberPage, "281");
    await expectHome(memberPage);

    await page.goto("/en/family/keys");
    const reset = row.getByRole("button", {name: en.auth.resetPin, exact: true});
    await neutralControl(reset);
    await row.scrollIntoViewIfNeeded();
    await capture(page, "reset-pin-neutral");
    await reset.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await capture(page, "reset-pin-sheet");
    await page.getByRole("dialog").getByRole("button", {name: en.ui.close, exact: true}).click();

    await page.goto(`/en/exchanges/${exchangeId}/manage`);
    await page.locator("summary").filter({hasText: en.draw.participation}).click();
    const remove = page.getByRole("button", {name: en.draw.dropout.replace("{name}", "Marta"), exact: true});
    await neutralControl(remove);
    await remove.scrollIntoViewIfNeeded();
    await capture(page, "participation-neutral");
    await remove.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", {name: en.draw.season.dropoutTitle.replace("{name}", "Marta"), exact: true})).toBeVisible();
    await sheet.getByRole("button", {name: en.ui.close, exact: true}).click();
    await expect(remove).toBeVisible();
  } finally {
    await member.close();
    if (familyId) {
      const database = connectDatabase(process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL!);
      try { await database.db.delete(families).where(eq(families.id, familyId)); }
      finally { await database.close(); }
    }
  }
});
