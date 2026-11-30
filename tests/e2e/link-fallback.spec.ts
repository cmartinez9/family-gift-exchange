import {randomUUID} from "node:crypto";
import {expect, test, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, items, people} from "../../src/server/db/schema";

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
  } finally {
    await seed(familyId, (tx) => tx.delete(families).where(eq(families.id, familyId)).execute());
  }
});
