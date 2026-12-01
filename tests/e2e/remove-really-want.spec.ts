import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {expect, test, type Browser, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {hashPin} from "../../src/server/auth/pin";
import {pinCredentials} from "../../src/server/auth/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, participants, people} from "../../src/server/db/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {openPerson} from "../helpers/open-person";

test.setTimeout(90_000);
const retired = /really want|lo quier[eo] mucho|favorite\/not favorite/i;

async function noItemPreference(page: Page) {
  await expect(page.getByText(retired)).toHaveCount(0);
  await expect(page.getByRole("button", {name: retired})).toHaveCount(0);
  await expect(page.getByRole("checkbox", {name: retired})).toHaveCount(0);
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const path = process.env.E2E_EVIDENCE_DIR
    ? join(process.env.E2E_EVIDENCE_DIR, `${test.info().project.name}-${name}.png`)
    : test.info().outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: true, animations: "disabled"});
  await test.info().attach(name, {path, contentType: "image/png"});
}

// Only the starting family, authenticated devices, and old starred values are fixtures.
// All item/profile saves, recipient reveals, and claims go through the running app.
async function family(browser: Browser, baseURL: string) {
  const database = connectDatabase(process.env.DATABASE_URL!);
  const familyId = randomUUID(), exchangeId = randomUUID();
  const ids = Array.from({length: 4}, () => randomUUID());
  const names = ["Ana", "Beto", "Carol", "Dario"];
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const pairs = new Map(ids.map((id, i) => [id, ids[(i + 3) % 4]]));
  await database.db.insert(families).values({id: familyId, name: "Winter family"});
  await database.db.insert(people).values(ids.map((id, i) => ({familyId, id, displayName: names[i], role: i === 2 ? "organizer" as const : "member" as const})));
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values(ids.map(personId => ({familyId, personId, pinHash, joinedAt: new Date(), changedAt: new Date()})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Winter exchange", giftDay: "2026-12-25", budgetAmount: "50", status: "drawn", drawVersion: 1,
    seal: drawSeal(key, familyId, exchangeId, 1, pairs)});
  await database.db.insert(participants).values(ids.map(personId => ({familyId, exchangeId, personId})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId, roster: ids.map(id => ({id, householdId: null, helperId: null})), keepApart: []});
  await database.db.insert(assignments).values([...pairs].map(([giverId, recipientId]) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, recipientId)})));
  const [legacy] = await database.db.insert(items).values([
    {familyId, ownerId: ids[0], kind: "note", title: "Wool scarf", note: "Pine green", price: "24", starred: true, position: 0},
    {familyId, ownerId: ids[0], kind: "note", title: "Winter puzzle", price: "12", starred: false, position: 1},
  ]).returning({id: items.id});
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  return {familyId, exchangeId, ownerId: ids[0], legacyId: legacy.id, database,
    async device(index: number) {
      const token = secret();
      const session = await runForFamily(database.db, familyId, tx => createSession(tx, familyId, ids[index], digest(token), "iphone", new Date()));
      const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
      contexts.push(context);
      await context.addCookies([
        {name: "__Host-fge-session", value: session.cookie, url: baseURL, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-device", value: token, url: baseURL, secure: true, httpOnly: true, sameSite: "Lax"},
      ]);
      return context.newPage();
    },
    async saved() {
      return database.db.select({title: items.title, note: items.note, price: items.price, kind: items.kind, starred: items.starred}).from(items)
        .where(and(eq(items.familyId, familyId), eq(items.ownerId, ids[0]))).orderBy(items.position);
    },
    async close() {
      await Promise.allSettled(contexts.map(context => context.close()));
      await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    },
  };
}

/** Simulates a form held open by an older client; the server must ignore its retired field. */
async function stalePreference(page: Page, titleLabel: string, value: string) {
  await page.getByLabel(titleLabel, {exact: true}).evaluate((field, value) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "starred";
    input.value = value;
    field.closest("form")!.append(input);
  }, value);
}

for (const locale of ["en", "es"] as const) {
  const {lists, getIn} = locale === "en" ? en : es;

  test(`item entry and legacy edits omit the preference; favorite colors still save in ${locale}`, async ({browser, baseURL}) => {
    const f = await family(browser, baseURL!);
    try {
      const page = await f.device(0);
      for (const kind of ["note", "link", "photo"] as const) {
        await page.goto(`/${locale}/lists/${f.ownerId}/items/new?kind=${kind === "photo" ? "note" : kind}`);
        await expect(page.getByLabel(lists.title, {exact: true})).toBeVisible();
        await noItemPreference(page);
        await expect(page.getByRole("checkbox")).toHaveCount(0);
        await page.getByLabel(lists.title, {exact: true}).fill(`New ${kind} gift`);
        await page.getByLabel(lists.price).fill("18.50");
        if (kind === "link") await page.getByLabel(lists.url).fill("https://gifts.invalid/winter/scarf");
        if (kind === "photo") {
          const buffer = await sharp({create: {width: 80, height: 80, channels: 3, background: "#52715b"}}).png().toBuffer();
          await page.getByLabel(lists.photo, {exact: true}).setInputFiles({name: "gift.png", mimeType: "image/png", buffer});
          await expect(page.getByLabel(lists.replacePhoto)).toBeAttached();
        }
        if (kind === "note") {
          await capture(page, `item-entry-${locale}`);
          await stalePreference(page, lists.title, "on");
        }
        await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
        await expect(page.getByRole("article", {name: `New ${kind} gift`, exact: true})).toBeVisible();
      }
      await noItemPreference(page);
      const oldCard = page.getByRole("article", {name: "Wool scarf", exact: true});
      await expect(oldCard.getByRole("button", {pressed: true})).toHaveCount(0);
      await oldCard.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Wool scarf")}).click();
      const sheet = page.getByRole("dialog", {name: lists.editItem});
      await expect(sheet).toBeVisible();
      await noItemPreference(page);
      await expect(sheet.getByRole("checkbox")).toHaveCount(0);
      await sheet.getByRole("textbox", {name: lists.note, exact: true}).fill("Soft wool, any green");
      await sheet.getByLabel(lists.price).fill("25");
      await capture(page, `legacy-edit-${locale}`);
      await stalePreference(page, lists.title, "off");
      await sheet.getByRole("button", {name: lists.saveItem, exact: true}).click();
      await expect(sheet).toBeHidden();
      await page.reload();
      await expect(oldCard.getByText("Soft wool, any green")).toBeVisible();
      await noItemPreference(page);
      await capture(page, `own-list-${locale}`);
      // The direct edit URL is also a supported full-page form.
      await page.goto(`/${locale}/lists/${f.ownerId}/items/${f.legacyId}/edit`);
      await expect(page.getByLabel(lists.price)).toHaveValue("25.00");
      await noItemPreference(page);
      const rows = await f.saved();
      expect(rows.find(row => row.title === "Wool scarf")).toMatchObject({starred: true, note: "Soft wool, any green", price: "25.00"});
      expect(rows.filter(row => row.title.startsWith("New ")).every(row => row.starred === false)).toBe(true);
      if (process.env.E2E_EVIDENCE_DIR) writeFileSync(join(process.env.E2E_EVIDENCE_DIR, `${test.info().project.name}-persisted-items-${locale}.json`), JSON.stringify(rows, null, 2));

      await page.goto(`/${locale}/lists/${f.ownerId}/profile`);
      const colors = page.getByLabel(lists.aboutField.colors);
      await expect(colors).toBeVisible();
      await colors.fill("Pine green and gold");
      const saved = page.waitForResponse(response => response.request().method() === "POST");
      await colors.blur();
      expect((await saved).ok()).toBe(true);
      await page.reload();
      await expect(colors).toHaveValue("Pine green and gold");
      await colors.scrollIntoViewIfNeeded();
      await capture(page, `favorite-colors-${locale}`);
    } finally { await f.close(); }
  });

  test(`welcome words, photo, and link entry omit the preference and save in ${locale}`, async ({browser, baseURL}) => {
    const f = await family(browser, baseURL!);
    try {
      const page = await f.device(0);
      await page.goto(`/${locale}/welcome/list`);
      await page.getByRole("button", {name: getIn.paste.yourself, exact: true}).click();
      await expect(page.getByLabel(getIn.add.what)).toBeVisible();
      await noItemPreference(page);
      await page.getByLabel(getIn.add.what).fill("Welcome coffee gift");
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/home-screen$`));
      await page.goto(`/${locale}/welcome/list`);
      await page.getByRole("button", {name: getIn.paste.yourself, exact: true}).click();
      await page.getByRole("button", {name: getIn.add.photo, exact: true}).click();
      const buffer = await sharp({create: {width: 80, height: 80, channels: 3, background: "#a9cabe"}}).png().toBuffer();
      await page.locator('input[type="file"]').setInputFiles({name: "welcome.png", mimeType: "image/png", buffer});
      await page.getByLabel(getIn.add.photoTitle).fill("Welcome photo gift");
      await noItemPreference(page);
      await expect(page.getByRole("button", {name: getIn.add.add, exact: true})).toBeEnabled();
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/home-screen$`));
      await page.goto(`/${locale}/welcome/list`);
      await page.getByLabel(getIn.paste.field).fill("https://gifts.invalid/winter/welcome-scarf");
      await expect(page.getByRole("textbox", {name: getIn.paste.noteField, exact: true})).toBeVisible();
      await page.getByRole("textbox", {name: getIn.paste.noteField, exact: true}).fill("A green scarf");
      await noItemPreference(page);
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await capture(page, `welcome-link-${locale}`);
      // Older welcome clients also submitted a starred field.
      await stalePreference(page, getIn.paste.field, "on");
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/home-screen$`));
      await page.goto(`/${locale}/lists/${f.ownerId}`);
      await expect(page.getByRole("article", {name: "Welcome coffee gift", exact: true})).toBeVisible();
      await expect(page.getByRole("article", {name: "Welcome photo gift", exact: true})).toBeVisible();
      await expect(page.getByText("A green scarf", {exact: true})).toBeVisible();
      expect((await f.saved()).filter(row => row.title !== "Wool scarf").every(row => !row.starred)).toBe(true);
      await noItemPreference(page);
    } finally { await f.close(); }
  });

  test(`a giver sees no priority on legacy starred gifts and can claim them in ${locale}`, async ({browser, baseURL}) => {
    const f = await family(browser, baseURL!);
    try {
      const page = await f.device(1);
      await page.goto(`/${locale}/exchanges/${f.exchangeId}`);
      expect(await openPerson(page)).toBe("Ana");
      await expect(page.getByRole("heading", {name: "Wool scarf", exact: true})).toBeVisible();
      await noItemPreference(page);
      await capture(page, `recipient-page-${locale}`);
      await page.getByRole("link", {name: (locale === "en" ? en : es).draw.viewWishlist.replace("{name}", "Ana"), exact: true}).click();
      const card = page.getByRole("article", {name: "Wool scarf", exact: true});
      await expect(card.getByRole("button", {name: lists.claim, exact: true})).toBeVisible();
      await noItemPreference(page);
      await capture(page, `giver-unclaimed-${locale}`);
      await card.getByRole("button", {name: lists.claim, exact: true}).click();
      await expect(card).toHaveAttribute("aria-busy", "false");
      await expect(card.getByText(lists.mine, {exact: true})).toBeVisible();
      await page.reload();
      await expect(card.getByText(lists.mine, {exact: true})).toBeVisible();
      await noItemPreference(page);
      await capture(page, `giver-claimed-${locale}`);
      await page.goto(`/${locale}/lists/getting`);
      await expect(page.getByText("Wool scarf", {exact: true})).toBeVisible();
      await noItemPreference(page);
    } finally { await f.close(); }
  });
}
