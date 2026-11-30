import {createHash, randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {expect, test, type Locator, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, items, people} from "../../src/server/db/schema";
import {settled} from "../helpers/pin-pad";

// Real store requests, real server actions, and persisted rows: no network or service mocks.
// Opt in explicitly; retailer availability must not make the normal CI suite flaky.
test.skip(process.env.E2E_LIVE_STORES !== "1", "Set E2E_LIVE_STORES=1 to exercise real retailer requests.");
const shots = process.env.E2E_EVIDENCE_DIR;
const uniqlo = (id = "478965", color?: string) =>
  `https://www.uniqlo.com/us/en/products/E${id}-000/00${color ? `?colorDisplayCode=${color}` : ""}`;
let familyId = "";
let ownerId = "";
let observations: unknown[];

test.use({reducedMotion: "reduce"});
async function inFamily<T>(action: Parameters<typeof runForFamily<T>>[2]) {
  const {db, close} = connectDatabase(process.env.DATABASE_URL!);
  try { return await runForFamily(db, familyId, action); } finally { await close(); }
}
const stored = () => inFamily(tx => tx.select().from(items).where(eq(items.ownerId, ownerId)).orderBy(items.position));
async function photograph(page: Page, label: string, target?: Locator) {
  if (!shots) return;
  mkdirSync(shots, {recursive: true});
  await expect(page.locator(".fge-toast")).toHaveCSS("opacity", "0");
  if (target) await target.screenshot({path: join(shots, `${label}.png`)});
  else await page.screenshot({path: join(shots, `${label}.png`), fullPage: true});
}
function observe(label: string, row: Awaited<ReturnType<typeof stored>>[number]) {
  observations.push({label, id: row.id, title: row.title, url: row.url, store: row.store,
    price: row.price, imageKey: row.imageKey, preview: row.preview});
}
async function start(page: Page, locale: "en" | "es") {
  const {auth} = locale === "en" ? en : es;
  await page.goto(`/${locale}/start`);
  await page.getByLabel(auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE ?? process.env.ORGANIZER_INVITE_CODE!);
  await page.getByLabel(auth.familyName).fill(`Live links ${randomUUID().slice(0, 8)}`);
  await page.getByLabel(auth.yourName).fill("Rosa");
  await page.getByLabel(auth.pin, {exact: true}).fill("4268");
  await page.getByLabel(auth.confirmPin).fill("4268");
  await page.getByRole("button", {name: auth.createFamily}).click();
  await page.getByRole("link", {name: auth.notNow}).click();
  await expect(page).not.toHaveURL(/face-id/);
  familyId = (await page.context().cookies()).find(c => c.name === "__Host-fge-session")!.value.split(".")[0];
  const [owner] = await inFamily(tx => tx.select({id: people.id}).from(people).where(eq(people.familyId, familyId)));
  ownerId = owner.id;
}
async function complete(index: number) {
  await expect.poll(async () => (await stored())[index]?.preview?.pending, {timeout: 25_000}).toBeUndefined();
  return (await stored())[index];
}
async function addFromList(page: Page, locale: "en" | "es", link: string, signed: boolean, title?: string) {
  const {lists} = locale === "en" ? en : es;
  await page.goto(`/${locale}/lists/${ownerId}/items/new?kind=link`);
  await page.getByLabel(lists.url).fill(link);
  if (signed) {
    await page.getByRole("button", {name: lists.preview, exact: true}).click();
    await expect(page.locator('input[name="draft"]')).toBeAttached({timeout: 15_000});
  } else await expect(page.locator('input[name="draft"]')).toHaveCount(0);
  if (title) await page.getByLabel(lists.title, {exact: true}).fill(title);
  await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/lists/${ownerId}(?:\\?|$)`));
}

test.beforeEach(() => {
  observations = [];
  if (shots) mkdirSync(shots, {recursive: true});
});
test.afterEach(async ({}, info) => {
  if (shots) writeFileSync(join(shots, `${info.title.replace(/[^a-zA-Z0-9]+/g, "-")}.json`), JSON.stringify(observations, null, 2));
  if (familyId) await inFamily(tx => tx.delete(families).where(eq(families.id, familyId)).execute());
  familyId = "";
});

for (const locale of ["en", "es"] as const) {
  const {lists, getIn} = locale === "en" ? en : es;
  // No translated "Something from …": the store's name alone, in every language.
  const title = "UNIQLO";
  test(`${locale}: list saves an unnamed UNIQLO link before and after preview`, async ({page}) => {
    await start(page, locale);
    for (const signed of [false, true]) {
      await addFromList(page, locale, uniqlo("478965", signed ? "00" : undefined), signed);
      const row = await complete(signed ? 1 : 0);
      expect(row.title).toBe(title);
      expect(row.preview?.untitled).toBe(title);
      await page.reload();
      await expect(page.getByRole("article", {name: title, exact: true})).toHaveCount(signed ? 2 : 1);
      observe(signed ? "signed preview" : "immediate save and deferred fill", row);
      await photograph(page, `${locale}-list-${signed ? "signed" : "immediate"}-fallback`);
    }
  });
  for (const signed of [false, true]) {
    test(`${locale}: onboarding saves the store-name fallback with ${signed ? "signed preview" : "immediate save"}`, async ({page}) => {
      await start(page, locale);
      await page.goto(`/${locale}/welcome/list`);
      await page.getByLabel(getIn.paste.field).fill(uniqlo());
      if (signed) await expect(page.locator('input[name="draft"]')).toBeAttached({timeout: 15_000});
      else await expect(page.locator('input[name="draft"]')).toHaveCount(0);
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/done$`));
      const row = await complete(0);
      expect(row.title).toBe(title);
      expect(row.preview?.untitled).toBe(title);
      observe("first item persisted", row);
      await page.goto(`/${locale}/lists/${ownerId}`);
      await expect(page.getByRole("article", {name: title, exact: true})).toBeVisible();
      await photograph(page, `${locale}-onboarding-${signed ? "signed" : "immediate"}-saved`);
    });
  }
  test(`${locale}: replacing an automatic title applies fallback while preserving a custom title`, async ({page}) => {
    await start(page, locale);
    await addFromList(page, locale, `Crew Neck T-Shirt ${uniqlo("422992")}`, false);
    const original = await complete(0);
    expect(original.title).toBe("Crew Neck T-Shirt");
    await page.reload();
    await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", original.title), exact: true}).click();
    const sheet = page.getByRole("dialog", {name: lists.editItem});
    await sheet.getByLabel(lists.url).fill(uniqlo());
    // Keep the automatic title submitted by the existing edit form.
    await expect(sheet.getByLabel(lists.title, {exact: true})).toHaveValue(original.title);
    await sheet.getByRole("button", {name: lists.saveItem, exact: true}).click();
    await expect(sheet).not.toBeVisible();
    const changed = (await stored())[0];
    expect(changed).toMatchObject({title, url: uniqlo()});
    observe("automatic title after replacing link", changed);
    await photograph(page, `${locale}-edit-automatic-fallback`);
    await addFromList(page, locale, uniqlo("422992"), false, "Rosa's special sweater");
    await complete(1);
    await page.reload();
    await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Rosa's special sweater"), exact: true}).click();
    await sheet.getByLabel(lists.url).fill(uniqlo());
    await sheet.getByRole("button", {name: lists.saveItem, exact: true}).click();
    await expect(sheet).not.toBeVisible();
    const custom = (await stored())[1];
    expect(custom).toMatchObject({title: "Rosa's special sweater", url: uniqlo()});
    observe("custom title preserved after replacing link", custom);
    await photograph(page, `${locale}-edit-custom-kept`);
  });
}

test("UNIQLO plain link recovers a picture and an unavailable explicit color never substitutes another", async ({page}) => {
  await start(page, "en");
  for (const [index, color] of [undefined, "69", "56"].entries()) {
    await addFromList(page, "en", uniqlo("475296", color), true);
    const row = (await stored())[index];
    expect(row.title).toBe("UNIQLO");
    if (color === "56") expect(row.imageKey).toBeNull();
    else {
      expect(row.imageKey).toBeTruthy();
      // Compare the live CDN picture by digest so a mismatch never formats a huge byte diff.
      const picture = execFileSync("curl", ["-4", "-fsS", "--max-time", "10",
        `https://image.uniqlo.com/UQ/ST3/us/imagesgoods/475296/item/usgoods_${color ?? "09"}_475296_3x4.jpg`]);
      const expected = await sharp(picture).autoOrient().resize({width: 1200, height: 1200, fit: "inside", withoutEnlargement: true}).webp({quality: 76}).toBuffer();
      const actual = readFileSync(join(process.env.LIST_PHOTO_DIR!, row.imageKey!));
      const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
      expect(digest(actual)).toBe(digest(expected));
      observations.push({label: `picture matches live color ${color ?? "09"}`, sha256: digest(actual)});
      const card = page.getByRole("article").nth(index);
      await expect.poll(() => card.locator("img").evaluateAll((imgs: HTMLImageElement[]) => imgs.some(img => img.complete && img.naturalWidth > 40))).toBe(true);
    }
    observe(color ? `explicit color ${color}` : "plain link found an available black picture", row);
    await photograph(page, `uniqlo-color-${color ?? "plain"}`, page.getByRole("article").nth(index));
  }
});

test("Amazon buy-box price appears in preview and survives saving", async ({page}) => {
  await start(page, "en");
  await page.goto(`/en/lists/${ownerId}/items/new?kind=link`);
  await page.getByLabel(en.lists.url).fill("https://www.amazon.com/dp/B0FQFB8FMG");
  const response = page.waitForResponse(r => r.url().endsWith("/link-preview") && r.request().method() === "POST");
  await page.getByRole("button", {name: en.lists.preview, exact: true}).click();
  const {card} = await (await response).json();
  observations.push({label: "real Amazon preview", ...card, photo: Boolean(card?.photo), favicon: Boolean(card?.favicon), ticket: Boolean(card?.ticket)});
  await expect(page.locator('input[name="draft"]')).toBeAttached();
  await photograph(page, "amazon-live-preview");
  await expect(page.getByLabel(en.lists.price)).toHaveValue(card.price ?? "");
  await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
  await expect(page).toHaveURL(new RegExp(`/en/lists/${ownerId}(?:\\?|$)`));
  const row = (await stored())[0];
  expect(row.price).toBe(card.price);
  observe("Amazon price persisted", row);
  if (row.imageKey) {
    const gift = page.getByRole("article", {name: row.title, exact: true});
    await expect.poll(() => gift.locator("img").evaluateAll((images: HTMLImageElement[]) =>
      images.some(image => image.complete && image.naturalWidth > 40))).toBe(true);
  }
  await settled(page);
  await photograph(page, "amazon-live-saved");
  test.skip(card.price === null, "Amazon did not supply a buy-box price to this host; inspect server log and upstream access evidence.");
});

test("store links keep readable names and Target accepts its documented manual price", async ({page}) => {
  await start(page, "en");
  const examples = [
    {name: "Best Buy without SKU", link: "https://www.bestbuy.com/product/apple-airpods-pro-3-white/JJGCQLYK5F"},
    {name: "Nordstrom shared name", link: "Nordstrom Cashmere Crewneck Sweater https://www.nordstrom.com/s/8129141"},
    {name: "Walmart AirPods", link: "https://www.walmart.com/ip/AirPods-Pro-USB-C/5689919121"},
    {name: "Target manual price", link: "https://www.target.com/p/fleece-robe/-/A-90792706", price: "24.99"},
  ];
  for (const [index, example] of examples.entries()) {
    await page.goto(`/en/lists/${ownerId}/items/new?kind=link`);
    await page.getByLabel(en.lists.url).fill(example.link);
    await page.getByRole("button", {name: en.lists.preview, exact: true}).click();
    await expect(page.locator('input[name="draft"]')).toBeAttached();
    if (example.price) await page.getByLabel(en.lists.price).fill(example.price);
    await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await expect(page).toHaveURL(new RegExp(`/en/lists/${ownerId}(?:\\?|$)`));
    const row = (await stored())[index];
    expect(row.title).toBeTruthy();
    expect(row.title).not.toBe(row.store);
    if (example.name === "Nordstrom shared name") expect(row.title).toBe("Nordstrom Cashmere Crewneck Sweater");
    if (example.price) expect(row.price).toBe(example.price);
    observe(example.name, row);
    const card = page.getByRole("article", {name: row.title, exact: true});
    await expect(card).toBeVisible();
    if (row.imageKey) await expect.poll(() => card.locator("img").evaluateAll((imgs: HTMLImageElement[]) =>
      imgs.some(img => img.complete && img.naturalWidth > 40))).toBe(true);
    await photograph(page, `store-${index + 1}-saved`, card);
  }
});
