import {randomUUID} from "node:crypto";
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import AxeBuilder from "@axe-core/playwright";
import {expect, test, type Browser, type BrowserContextOptions, type Page} from "@playwright/test";
import {and, asc, eq, isNull} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {pinCredentials, sessions} from "../../src/server/auth/schema";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {claims, families, items, outbox, people} from "../../src/server/db/schema";
import {largest, layoutProblems, phone} from "../helpers/largest-text";
import {settled} from "../helpers/pin-pad";

// "Add to my list too", option C: a thing on someone else's list opens in a form to check, then lands at
// the end of the list you act for. A fictional family: Clover browses Hazel's list, Bramble has marked one
// of Hazel's things, and Clover looks after Pip.
const names = ["Clover", "Hazel", "Bramble", "Pip"] as const;
type Name = (typeof names)[number];
const messages = {en, es} as const;

async function family(browser: Browser) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  const joinedAt = new Date(Date.now() - 7 * 86_400_000);
  await database.db.insert(families).values({id: familyId, name: `Thistle family ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name,
    role: name === "Clover" ? "organizer" as const : "member" as const})));
  await runForFamily(database.db, familyId, (tx) => tx.update(people).set({helperId: ids.Clover}).where(eq(people.id, ids.Pip)));
  await database.db.insert(pinCredentials).values([ids.Clover, ids.Hazel, ids.Bramble]
    .map((personId) => ({familyId, personId, pinHash, joinedAt, changedAt: joinedAt})));

  // Pictures sit where the test server's local photo storage keeps them (LIST_PHOTO_DIR).
  const picture = async (background: string) => {
    const key = `wishlist/${familyId}/${randomUUID()}.webp`;
    mkdirSync(join(process.env.LIST_PHOTO_DIR!, "wishlist", familyId), {recursive: true});
    writeFileSync(join(process.env.LIST_PHOTO_DIR!, key), await sharp({create: {width: 240, height: 240, channels: 3, background}}).webp().toBuffer());
    return key;
  };
  const things = await runForFamily(database.db, familyId, async (tx) => {
    const rows = await tx.insert(items).values([
      {familyId, ownerId: ids.Hazel, kind: "link" as const, position: 0, title: "Pour-over coffee set", price: "32.00",
        url: "https://www.target.com/p/pour-over/-/A-1", store: "Target", imageKey: await picture("#d8cfc4"),
        preview: {title: "Pour-over coffee set", price: "32.00", icon: "target", imageSource: "preview"}},
      {familyId, ownerId: ids.Hazel, kind: "photo" as const, position: 1, title: "A red enamel teapot like this one",
        note: "Saw it at the flea market. Any red one is perfect.", imageKey: await picture("#c0392b")},
      {familyId, ownerId: ids.Hazel, kind: "link" as const, position: 2, title: "Amazon", store: "Amazon",
        url: "https://www.amazon.com/dp/B0SLIPPERS", preview: {untitled: "Amazon", icon: "amazon"}},
      {familyId, ownerId: ids.Hazel, kind: "link" as const, position: 3, title: "Sourdough baking book", price: "24.50",
        url: "https://www.amazon.com/dp/B0SOURDOUGH", store: "Amazon", imageKey: await picture("#2f5d8a"),
        preview: {title: "Sourdough baking book", price: "24.50", icon: "amazon", imageSource: "preview"}},
      {familyId, ownerId: ids.Clover, kind: "note" as const, position: 0, title: "Garden gloves"},
    ]).returning({id: items.id, title: items.title});
    const byTitle = Object.fromEntries(rows.map((row) => [row.title, row.id]));
    await tx.insert(claims).values({familyId, itemId: byTitle["Sourdough baking book"], claimerId: ids.Bramble});
    return byTitle;
  });

  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const sessionIds: Partial<Record<Name, string>> = {};
  const origin = new URL(test.info().project.use.baseURL!).origin;
  async function signedIn(name: Name, options: BrowserContextOptions = phone) {
    const token = secret();
    const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[name], digest(token), "iphone", new Date()));
    sessionIds[name] = session.id;
    const context = await browser.newContext({...phone, ...options});
    contexts.push(context);
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
    return context.newPage();
  }
  /** Clover's session starts acting for Pip, as "Help Pip" does. */
  const helpPip = () => runForFamily(database.db, familyId, (tx) => tx.update(sessions).set({actingAs: ids.Pip})
    .where(and(eq(sessions.familyId, familyId), eq(sessions.id, sessionIds.Clover!))));
  const listOf = (name: Name) => runForFamily(database.db, familyId, (tx) => tx.select().from(items)
    .where(and(eq(items.familyId, familyId), eq(items.ownerId, ids[name]), isNull(items.archivedAt))).orderBy(asc(items.position)));
  const notices = () => runForFamily(database.db, familyId, (tx) => tx.select().from(outbox).where(eq(outbox.familyId, familyId)));
  return {familyId, ids, things, signedIn, helpPip, listOf, notices, async close() {
    await Promise.allSettled(contexts.map((context) => context.close()));
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

const card = (page: Page, title: string) => page.getByRole("article", {name: title, exact: true});

async function axe(page: Page) {
  await settled(page);
  expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
}

test.use({reducedMotion: "reduce"});

test("checks a thing in a form, adds it to the end of my list, and Undo takes it off", async ({browser}) => {
  const f = await family(browser);
  try {
    const {lists} = en;
    const page = await f.signedIn("Clover");
    const before = await f.notices();
    await page.goto(`/en/lists/${f.ids.Hazel}`);
    // Every card offers it, including one someone is already getting.
    for (const title of ["Pour-over coffee set", "A red enamel teapot like this one", "Amazon", "Sourdough baking book"]) {
      await expect(card(page, title).getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
    }
    await expect(card(page, "Sourdough baking book")).toContainText(lists.someone);
    await axe(page);

    // A store-name-only thing asks its name above the Name field.
    await card(page, "Amazon").getByRole("link", {name: lists.copy.add}).click();
    await expect(page).toHaveURL(new RegExp(`/en/lists/${f.ids.Hazel}/items/${f.things.Amazon}/copy$`));
    await expect(page.getByRole("heading", {name: lists.copy.title, exact: true})).toBeVisible();
    await expect(page.getByText(lists.copy.lead.replace("{name}", "Hazel"))).toBeVisible();
    await expect(page.getByRole("link", {name: lists.openStore.replace("{store}", "Amazon")})).toHaveAttribute("href", "https://www.amazon.com/dp/B0SLIPPERS");
    const name = page.getByLabel(lists.title, {exact: true});
    await expect(name).toHaveValue("");
    await expect(name).toHaveAccessibleDescription(lists.nameHint.replace("{store}", "Amazon"));
    await axe(page);
    await name.fill("Wool slippers");
    await page.getByLabel(lists.note, {exact: true}).fill("Size 8, any color");
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();

    // Back on Hazel's list: the card says so, and the toast offers Undo.
    await expect(page).toHaveURL(new RegExp(`/en/lists/${f.ids.Hazel}$`));
    await expect(card(page, "Amazon")).toContainText(lists.copy.onList);
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.seeIt, exact: true})).toHaveAttribute("href", `/en/lists/${f.ids.Clover}`);
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.add})).toHaveCount(0);
    await expect(page.getByRole("status").filter({hasText: lists.added})).toBeVisible();
    let mine = await f.listOf("Clover");
    expect(mine.map((thing) => [thing.title, thing.note, thing.copiedFromItemId])).toEqual([
      ["Garden gloves", null, null], ["Wool slippers", "Size 8, any color", f.things.Amazon],
    ]);
    await page.getByRole("button", {name: en.ui.undo, exact: true}).click();
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.add})).toBeVisible();
    await expect.poll(async () => (await f.listOf("Clover")).length).toBe(1);

    // Their note and their own photo come across; the note is mine to change.
    await card(page, "A red enamel teapot like this one").getByRole("link", {name: lists.copy.add}).click();
    const note = page.getByLabel(lists.note, {exact: true});
    await expect(note).toHaveValue("Saw it at the flea market. Any red one is perfect.");
    await expect(page.getByLabel(lists.title, {exact: true})).toHaveValue("A red enamel teapot like this one");
    await note.fill("Saw it at the flea market. Any red one is perfect. Mine in green, please!");
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "A red enamel teapot like this one")).toContainText(lists.copy.onList);
    mine = await f.listOf("Clover");
    expect(mine.at(-1)).toMatchObject({title: "A red enamel teapot like this one", kind: "photo",
      note: "Saw it at the flea market. Any red one is perfect. Mine in green, please!"});
    const [theirs] = (await f.listOf("Hazel")).filter((thing) => thing.id === f.things["A red enamel teapot like this one"]);
    expect(mine.at(-1)!.imageKey).toBeTruthy();
    expect(mine.at(-1)!.imageKey).not.toBe(theirs.imageKey);
    expect(theirs.note).toBe("Saw it at the flea market. Any red one is perfect.");

    // See it opens My list, with the copy at the end and its picture.
    await card(page, "A red enamel teapot like this one").getByRole("link", {name: lists.copy.seeIt}).click();
    await expect(page.getByRole("heading", {name: lists.myList, exact: true})).toBeVisible();
    const copy = page.getByRole("article").last();
    await expect(copy).toHaveAccessibleName("A red enamel teapot like this one");
    await expect.poll(() => copy.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);

    // Hazel is told nothing and sees nothing new; Bramble's mark stays on Hazel's thing.
    const hazel = await f.signedIn("Hazel");
    await hazel.goto(`/en/lists/${f.ids.Hazel}`);
    await expect(hazel.getByRole("article")).toHaveCount(4);
    await expect(hazel.getByText(lists.copy.onList)).toHaveCount(0);
    expect(await f.notices()).toEqual(before);
    const bramble = await f.signedIn("Bramble");
    await bramble.goto(`/en/lists/${f.ids.Hazel}`);
    await expect(card(bramble, "Sourdough baking book")).toContainText(lists.mine);
    await expect(card(bramble, "A red enamel teapot like this one").getByRole("link", {name: lists.copy.add})).toBeVisible();
  } finally {
    await f.close();
  }
});

test("while helping, adds to the helped person's list and says so in Spanish", async ({browser}) => {
  const f = await family(browser);
  try {
    const {lists} = es;
    const page = await f.signedIn("Clover");
    await f.helpPip();
    await page.goto(`/es/lists/${f.ids.Hazel}`);
    const add = card(page, "Pour-over coffee set").getByRole("link", {name: "Agregar a la lista de Pip también", exact: true});
    await expect(add).toBeVisible();
    await add.click();
    await expect(page.getByRole("heading", {name: "Agregar a la lista de Pip", exact: true})).toBeVisible();
    await expect(page.getByText(lists.copy.lead.replace("{name}", "Hazel"))).toBeVisible();
    await expect(page.getByLabel(lists.price, {exact: true})).toHaveValue("32.00");
    await page.getByRole("button", {name: "Agregar a la lista de Pip", exact: true}).click();
    await expect(page.getByRole("status").filter({hasText: "Agregado a la lista de Pip"})).toBeVisible();
    await expect(card(page, "Pour-over coffee set")).toContainText("También está en la lista de Pip");
    await expect(card(page, "Pour-over coffee set").getByRole("link", {name: lists.copy.seeIt, exact: true}))
      .toHaveAttribute("href", `/es/lists/${f.ids.Pip}`);
    expect((await f.listOf("Pip")).map((thing) => thing.title)).toEqual(["Pour-over coffee set"]);
    expect((await f.listOf("Clover")).map((thing) => thing.title)).toEqual(["Garden gloves"]);
    await axe(page);
  } finally {
    await f.close();
  }
});

for (const language of ["en", "es"] as const) {
  test(`fits the cards and the form at the largest text size in ${language}`, async ({browser}) => {
    const f = await family(browser);
    try {
      const {lists} = messages[language];
      const page = await f.signedIn("Clover", {...phone, ...largest});
      await page.goto(`/${language}/lists/${f.ids.Hazel}`);
      await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.add})).toBeVisible();
      await settled(page);
      expect(await layoutProblems(page)).toEqual([]);
      await page.goto(`/${language}/lists/${f.ids.Hazel}/items/${f.things["A red enamel teapot like this one"]}/copy`);
      await expect(page.getByRole("heading", {name: lists.copy.title, exact: true})).toBeVisible();
      await settled(page);
      expect(await layoutProblems(page)).toEqual([]);
      await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
      await expect(card(page, "A red enamel teapot like this one")).toContainText(lists.copy.onList);
      await expect(page.getByRole("status").filter({hasText: lists.added})).toBeVisible();
      await settled(page);
      expect(await layoutProblems(page)).toEqual([]);
    } finally {
      await f.close();
    }
  });
}
