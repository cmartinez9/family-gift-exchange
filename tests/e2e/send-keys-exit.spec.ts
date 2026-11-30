import {randomUUID} from "node:crypto";
import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {and, eq, inArray} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase} from "../../src/server/db/database";
import {personalKeys} from "../../src/server/auth/schema";
import {families, people} from "../../src/server/db/schema";
import {settled} from "../helpers/pin-pad";

const names = ["Cedarfox", "Moonfinch", "Amberpine", "Silverfern"];
const database = () => connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);

/** A new family through setup's first four steps, drawn, and on to step 5, Send keys. */
async function atSendKeys(page: Page) {
  await page.goto("/en/start");
  await page.getByLabel("Organizer invitation code").fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
  await page.getByLabel("Family or exchange name").fill(`Keys ${randomUUID().slice(0, 8)}`);
  await page.getByLabel("Your name or nickname").fill(names[0]);
  await page.getByLabel("4-digit PIN", {exact: true}).fill("4268");
  await page.getByLabel("Type the PIN again").fill("4268");
  await page.getByRole("button", {name: "Create my family"}).click();
  await page.getByRole("link", {name: "Not now"}).click();
  await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
  const familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
  const exchangeId = page.url().match(/exchanges\/([^/]+)/)![1];
  await page.getByLabel("Exchange name", {exact: true}).fill("Winter keys");
  await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
  await page.getByLabel(en.draw.setup.addName, {exact: true}).fill(names.slice(1).join(", "));
  await page.getByRole("button", {name: en.draw.setup.add, exact: true}).click();
  await expect(page.getByRole("checkbox", {name: names[3], exact: true})).toBeChecked();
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
  await page.screenshot({path: info.outputPath(`${name}.png`), fullPage: true});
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
