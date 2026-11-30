import {randomUUID} from "node:crypto";
import {expect, test, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {claims, families, items, outbox, people} from "../../src/server/db/schema";
import {openKey, settled, skipFaceId} from "../helpers/pin-pad";

// A link whose store told the app nothing (Amazon refusing the server, say): an ordinary card named by the
// store alone, whose knit tile adds a photo and whose sheet takes the name and price.

test.use({reducedMotion: "reduce"});

async function seed<T>(familyId: string, action: Parameters<typeof runForFamily<T>>[2]) {
  const {db, close} = connectDatabase(process.env.DATABASE_URL!);
  try { return await runForFamily(db, familyId, action); } finally { await close(); }
}

async function startFamily(page: Page) {
  const {auth} = en;
  await page.goto("/en/start");
  await page.getByLabel(auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
  await page.getByLabel(auth.familyName).fill(`Evergreen ${randomUUID().slice(0, 6)}`);
  await page.getByLabel(auth.yourName).fill("Rosa");
  await page.getByLabel(auth.pin, {exact: true}).fill("4268");
  await page.getByLabel(auth.confirmPin).fill("4268");
  await page.getByRole("button", {name: auth.createFamily}).click();
  await page.getByRole("link", {name: auth.notNow}).click();
  await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle})).toBeVisible();
  return (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
}

test("a link the store told nothing about is an ordinary card its owner fills in", async ({page}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width: 402, height: 874});
  const {lists} = en;
  const familyId = await startFamily(page);
  try {
    const {rosa, ana, older} = await seed(familyId, async (tx) => {
      const [rosa] = await tx.select({id: people.id}).from(people).where(eq(people.familyId, familyId));
      const [ana] = await tx.insert(people).values({familyId, displayName: "Ana"}).returning({id: people.id});
      const unread = (ownerId: string, title: string) => ({
        familyId, ownerId, kind: "link" as const, title, store: "Amazon", url: "https://www.amazon.com/dp/B0CHWRXH8B", position: 0,
        preview: {icon: "amazon", productId: "B0CHWRXH8B", untitled: title},
      });
      // Rosa's was saved before as "Something from Amazon"; Ana's under the store's name alone.
      const [older] = await tx.insert(items).values([unread(rosa.id, "Something from Amazon"), unread(ana.id, "Amazon")])
        .returning({id: items.id});
      return {rosa: rosa.id, ana: ana.id, older: older.id};
    });

    // the edit page a direct link opens starts its name empty, like the sheet
    await page.goto(`/en/lists/${rosa}/items/${older}/edit`);
    await expect(page.getByLabel(lists.title, {exact: true})).toHaveValue("");
    await expect(page.getByText(lists.nameHint.replace("{store}", "Amazon"))).toBeVisible();

    await page.goto(`/en/lists/${rosa}`);
    const card = page.getByRole("article", {name: "Amazon", exact: true});
    // the heading's accessible name is its edit link's ("Edit Amazon"); its words are the store's alone
    await expect(card.locator("h2")).toHaveText("Amazon");
    await expect(card.getByText(lists.addDetails)).toBeVisible();
    await expect(page.getByText(/Something from/)).toHaveCount(0);
    await expect(page.locator('main [data-tone="next"]')).toHaveCount(0);
    await page.screenshot({path: test.info().outputPath("unnamed-owner-card.png"), fullPage: true});

    // the knit tile adds a photo in one step
    await card.getByLabel(lists.addPhotoOf.replace("{title}", "Amazon")).setInputFiles({
      name: "scarf.png", mimeType: "image/png",
      buffer: await sharp({create: {width: 400, height: 400, channels: 3, background: "#2f4a6b"}}).png().toBuffer(),
    });
    await expect(page.getByRole("status").filter({hasText: lists.photoAdded})).toBeVisible();
    await expect(card.locator("img")).toBeVisible();

    // the card opens the sheet, whose empty name keeps "Amazon" until the owner types one
    await card.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Amazon")}).click();
    const sheet = page.getByRole("dialog", {name: lists.editItem});
    const name = sheet.getByLabel(lists.title);
    await expect(name).toHaveValue("");
    await expect(sheet.getByText(lists.nameHint.replace("{store}", "Amazon"))).toBeVisible();
    await name.scrollIntoViewIfNeeded();
    await settled(page);
    await page.screenshot({path: test.info().outputPath("empty-name-edit-sheet.png"), fullPage: true});
    await sheet.getByLabel(lists.price).fill("24");
    await sheet.getByRole("button", {name: lists.saveItem}).click();
    await expect(sheet).toBeHidden();
    await expect(card.getByText(lists.addName)).toBeVisible();
    await card.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Amazon")}).click();
    await name.fill("Wool scarf, charcoal");
    await sheet.getByRole("button", {name: lists.saveItem}).click();
    await expect(sheet).toBeHidden();
    const named = page.getByRole("article", {name: "Wool scarf, charcoal"});
    await expect(named.getByText("Amazon · $24.00")).toBeVisible();
    await expect(named.getByText(lists.addName)).toHaveCount(0);
    await page.screenshot({path: test.info().outputPath("owner-filled-details.png"), fullPage: true});
    const [saved] = await seed(familyId, (tx) => tx.select({title: items.title, price: items.price, imageKey: items.imageKey})
      .from(items).where(and(eq(items.familyId, familyId), eq(items.ownerId, rosa))));
    expect(saved).toMatchObject({title: "Wool scarf, charcoal", price: "24.00"});
    expect(saved.imageKey).toBeTruthy();

    // a giver sees the store's name and where to see it, not the store twice
    await page.goto(`/en/lists/${ana}`);
    const gift = page.getByRole("article", {name: "Amazon", exact: true});
    await expect(gift.getByRole("link", {name: lists.openStore.replace("{store}", "Amazon")}))
      .toHaveAttribute("href", "https://www.amazon.com/dp/B0CHWRXH8B");
    // (the claim card keeps its claimed face drawn underneath, so the words come twice in the markup)
    await expect(gift.locator("h2").first()).toHaveText("Amazon");
    await expect(gift.locator("h2 + p").first()).toHaveText(lists.openStore.replace("{store}", "Amazon"));

    // the same name in Spanish
    await page.goto(`/es/lists/${ana}`);
    await expect(page.getByRole("article", {name: "Amazon", exact: true})
      .getByRole("link", {name: es.lists.openStore.replace("{store}", "Amazon")})).toBeVisible();
    await page.screenshot({path: test.info().outputPath("spanish-giver-card.png"), fullPage: true});
  } finally {
    await seed(familyId, (tx) => tx.delete(families).where(eq(families.id, familyId)).execute());
  }
});

test("a legacy unnamed claimed link stays quiet on an empty refresh and names its real edit consistently", async ({page, browser}) => {
  test.skip(process.env.E2E_LIVE_STORES !== "1", "Set E2E_LIVE_STORES=1 to refresh a real retailer link.");
  test.setTimeout(120_000);
  const {lists} = en;
  const familyId = await startFamily(page);
  const member = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 402, height: 874}, reducedMotion: "reduce"});
  try {
    await page.goto("/en/family");
    await page.locator("summary").filter({hasText: /^Add a person$/}).click();
    await page.getByRole("textbox", {name: en.auth.name}).fill("Ana");
    await page.getByRole("button", {name: en.auth.addMember}).click();
    await expect(page.getByRole("heading", {name: "Ana"})).toBeVisible();
    await page.getByRole("link", {name: en.auth.sendKeys}).click();
    await page.getByRole("button", {name: en.auth.prepareKey}).click();
    const url = (await page.getByText("Hi Ana! This is your private key", {exact: false}).innerText()).split(" ").at(-1)!;
    const buyer = await member.newPage();
    await openKey(buyer, url, "4268");
    await skipFaceId(buyer);

    const {ownerId, itemId} = await seed(familyId, async (tx) => {
      const [owner] = await tx.select({id: people.id}).from(people)
        .where(and(eq(people.familyId, familyId), eq(people.displayName, "Rosa")));
      const [item] = await tx.insert(items).values({familyId, ownerId: owner.id, kind: "link", store: "Amazon",
        title: "Something from Amazon", url: "https://www.amazon.com/robots.txt", position: 0,
        preview: {icon: "amazon", untitled: "Something from Amazon"},
      }).returning({id: items.id});
      return {ownerId: owner.id, itemId: item.id};
    });
    const stored = () => seed(familyId, async (tx) => {
      const [item] = await tx.select().from(items).where(eq(items.id, itemId));
      const messages = await tx.select({id: outbox.id}).from(outbox)
        .where(and(eq(outbox.familyId, familyId), eq(outbox.template, "claimed-item-changed")));
      return {item, messages};
    });
    await buyer.goto(`/en/lists/${ownerId}`);
    const gift = buyer.getByRole("article", {name: "Amazon", exact: true});
    await gift.getByRole("button", {name: lists.claim}).click();
    await expect(gift.getByText(lists.mine)).toBeVisible();
    await expect.poll(() => seed(familyId, tx => tx.select().from(claims).where(eq(claims.itemId, itemId))))
      .toHaveLength(1);
    await buyer.goto("/en/lists/getting");
    await expect(buyer.getByRole("article", {name: "Amazon", exact: true})).toBeVisible();
    await expect(buyer.getByText(/Something from Amazon/)).toHaveCount(0);
    await buyer.goto("/en");
    await expect(buyer.getByRole("link", {name: /Things I’m getting/})).toContainText("1 thing");
    await buyer.goto("/en/account");
    await expect(buyer.getByRole("link", {name: /Things I'm getting/})).toContainText("1 thing");
    const before = await stored();
    await page.goto(`/en/lists/${ownerId}`);
    await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Amazon")}).click();
    const sheet = page.getByRole("dialog", {name: lists.editItem});
    const refreshed = page.waitForResponse(response => response.request().method() === "POST");
    await sheet.getByRole("button", {name: lists.refresh}).click();
    expect((await refreshed).ok()).toBe(true);
    await expect(sheet).toBeHidden();
    const after = await stored();
    expect(after.item.title).toBe("Something from Amazon");
    expect(after.messages).toEqual(before.messages);
    await buyer.goto("/en/lists/getting");
    await expect(buyer.getByRole("article", {name: "Amazon", exact: true}).getByLabel(lists.bought)).toBeVisible();
    await expect(buyer.getByRole("button", {name: lists.changed.keep})).toHaveCount(0);
    await buyer.screenshot({path: test.info().outputPath("legacy-refresh-no-change.png"), fullPage: true});

    await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Amazon")}).click();
    await sheet.getByLabel(lists.title, {exact: true}).fill("Wool scarf");
    await sheet.getByRole("button", {name: lists.saveItem}).click();
    await expect(sheet).toBeHidden();
    await buyer.reload();
    const change = buyer.getByRole("article", {name: "Wool scarf", exact: true});
    await expect(change.locator('[data-changed="title"] del')).toHaveText(`${lists.changed.was} Amazon`);
    await expect(change.locator('[data-changed="title"] ins')).toHaveText(`${lists.changed.now} Wool scarf`);
    await expect(buyer.getByText(/Something from Amazon/)).toHaveCount(0);
    await buyer.screenshot({path: test.info().outputPath("legacy-title-change.png"), fullPage: true});
    await change.getByRole("button", {name: lists.changed.keep}).click();
    await expect(change.getByLabel(lists.bought)).toBeVisible();
  } finally {
    await member.close();
    await seed(familyId, tx => tx.delete(families).where(eq(families.id, familyId)).execute());
  }
});

test("a real Amazon link keeps shared names and lets its owner fill missing details", async ({page}, info) => {
  test.skip(process.env.E2E_LIVE_STORES !== "1", "Set E2E_LIVE_STORES=1 to exercise real retailer requests.");
  test.setTimeout(120_000);
  const {lists} = en;
  const familyId = await startFamily(page);
  try {
    const [owner] = await seed(familyId, tx => tx.select({id: people.id}).from(people).where(eq(people.familyId, familyId)));
    // Amazon's public plain-text page deterministically gives no product details, without intercepting requests.
    const link = "https://www.amazon.com/robots.txt";
    const preview = async (input: string) => {
      await page.goto(`/en/lists/${owner.id}/items/new?kind=link`);
      await page.getByLabel(lists.url).fill(input);
      const response = page.waitForResponse(r => r.url().endsWith("/link-preview") && r.request().method() === "POST");
      await page.getByRole("button", {name: lists.preview, exact: true}).click();
      const payload = await (await response).json();
      await expect(page.locator('input[name="draft"]')).toBeAttached();
      return payload.card;
    };
    const empty = await preview(link);
    expect(empty).toMatchObject({title: null, price: null, store: "Amazon"});
    await expect(page.getByText(lists.noDetails.replace("{store}", "Amazon"))).toBeVisible();
    await page.screenshot({path: info.outputPath("real-amazon-no-details-preview.png"), fullPage: true});
    await page.getByRole("button", {name: lists.saveItem}).click();
    await expect(page.getByRole("article", {name: "Amazon", exact: true})).toBeVisible();
    await expect(page.getByText(/Something from Amazon/)).toHaveCount(0);

    const named = await preview(`Amazon.com: Wool Scarf, Charcoal : Clothing ${link}`);
    expect(named).toMatchObject({title: "Wool Scarf, Charcoal", store: "Amazon"});
    await expect(page.getByLabel(lists.title, {exact: true})).toHaveValue("Wool Scarf, Charcoal");
    await expect(page.getByText(lists.noPicture.replace("{store}", "Amazon"))).toBeVisible();
    await expect(page.getByText(lists.noDetails.replace("{store}", "Amazon"))).toHaveCount(0);
    await page.getByLabel(lists.price).fill("24");
    await page.screenshot({path: info.outputPath("real-amazon-shared-name-preview.png"), fullPage: true});
    await page.getByRole("button", {name: lists.saveItem}).click();
    const card = page.getByRole("article", {name: "Wool Scarf, Charcoal", exact: true});
    await expect(card.getByText("Amazon · $24.00")).toBeVisible();
    await page.reload();
    await expect(card).toBeVisible();
    await page.screenshot({path: info.outputPath("real-amazon-persisted-cards.png"), fullPage: true});

    // Replacing an unnamed link with a store that supplies a name must remove the missing-name hint.
    await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Amazon")}).click();
    const sheet = page.getByRole("dialog", {name: lists.editItem});
    await expect(sheet.getByText(lists.nameHint.replace("{store}", "Amazon"))).toBeVisible();
    await sheet.getByLabel(lists.url).fill("Desk lamp https://www.target.com/robots.txt");
    await sheet.getByRole("button", {name: lists.preview, exact: true}).click();
    await expect(sheet.getByLabel(lists.title, {exact: true})).toHaveValue("Desk lamp");
    await expect(sheet.getByText(lists.nameHint.replace("{store}", "Target"))).toHaveCount(0);
    await sheet.getByLabel(lists.title, {exact: true}).scrollIntoViewIfNeeded();
    await page.screenshot({path: info.outputPath("replacement-store-name-no-hint.png"), fullPage: true});
    await sheet.getByRole("button", {name: lists.saveItem}).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("article", {name: "Desk lamp", exact: true})).toBeVisible();

    // A long, hostile share phrase must finish through the real preview route and leave the app responsive.
    const hostile = `shared from${" on".repeat(700)}${" ".repeat(500)}!x ${link}`;
    const started = Date.now();
    await preview(hostile);
    expect(Date.now() - started).toBeLessThan(15_000);
    await page.goto("/en");
    await expect(page.getByRole("heading", {name: en.ui.tabs.home, exact: true})).toBeVisible();
  } finally {
    await seed(familyId, tx => tx.delete(families).where(eq(families.id, familyId)).execute());
  }
});
