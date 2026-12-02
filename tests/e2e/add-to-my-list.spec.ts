import {randomUUID} from "node:crypto";
import {mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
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
import {connectDatabase, runForFamily, type FamilyTransaction} from "../../src/server/db/database";
import {claims, exchanges, families, items, outbox, participants, people} from "../../src/server/db/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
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
  const mutate = <T,>(action: (tx: FamilyTransaction) => Promise<T>) => runForFamily(database.db, familyId, action);
  async function drawnPerson() {
    const exchangeId = randomUUID();
    const playing = [ids.Clover, ids.Hazel, ids.Pip, ids.Bramble];
    const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
    const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
    // Seeding the sealed draw uses the fixture's administrator connection, as other person-page tests do.
    await database.db.transaction(async (tx) => {
      await tx.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
        budgetAmount: "50", status: "drawn", drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, next)});
      await tx.insert(participants).values(playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const, seenVersion: 1})));
      await tx.insert(drawRuleSnapshots).values({familyId, exchangeId,
        roster: playing.map((id) => ({id, helperId: id === ids.Pip ? ids.Clover : null, householdId: null})), keepApart: []});
      await tx.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
        recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
    });
    return exchangeId;
  }
  return {familyId, ids, things, signedIn, helpPip, listOf, notices, mutate, drawnPerson, async close() {
    await Promise.allSettled(contexts.map((context) => context.close()));
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

const card = (page: Page, title: string) => page.getByRole("article", {name: title, exact: true});

async function shot(page: Page, name: string) {
  await settled(page);
  await page.screenshot({path: test.info().outputPath(`${name}.png`), fullPage: true});
}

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
    await shot(page, "family-list-copy-actions");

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
    await shot(page, "checked-copy-form");
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();

    // Back on Hazel's list: the card says so, and the toast offers Undo.
    await expect(page).toHaveURL(new RegExp(`/en/lists/${f.ids.Hazel}$`));
    await expect(card(page, "Amazon")).toContainText(lists.copy.onList);
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.seeIt, exact: true})).toHaveAttribute("href", `/en/lists/${f.ids.Clover}`);
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.add})).toHaveCount(0);
    await expect(page.getByRole("status").filter({hasText: lists.added})).toBeVisible();
    await shot(page, "added-copy-and-undo");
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
    await shot(page, "own-list-independent-photo");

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
    await shot(page, "spanish-helped-list-copy");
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
      await shot(page, `largest-text-${language}-list`);
      await page.goto(`/${language}/lists/${f.ids.Hazel}/items/${f.things["A red enamel teapot like this one"]}/copy`);
      await expect(page.getByRole("heading", {name: lists.copy.title, exact: true})).toBeVisible();
      await settled(page);
      expect(await layoutProblems(page)).toEqual([]);
      await shot(page, `largest-text-${language}-copy-form`);
      await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
      await expect(card(page, "A red enamel teapot like this one")).toContainText(lists.copy.onList);
      await expect(page.getByRole("status").filter({hasText: lists.added})).toBeVisible();
      await settled(page);
      expect(await layoutProblems(page)).toEqual([]);
      await shot(page, `largest-text-${language}-saved-copy`);
    } finally {
      await f.close();
    }
  });
}

for (const language of ["en", "es"] as const) {
  test(`copy validation: Your person returns to its own cards after copying a claimed gift in ${language}`, async ({browser}) => {
    const f = await family(browser);
    try {
      const {lists, ui} = messages[language];
      const exchangeId = await f.drawnPerson();
      const page = await f.signedIn("Clover");
      const path = `/${language}/exchanges/${exchangeId}`;
      const personCard = (title: string) => page.getByRole("listitem").filter({has: page.getByRole("heading", {name: title, exact: true})});
      await page.goto(path);
      for (const title of ["Pour-over coffee set", "A red enamel teapot like this one", "Amazon", "Sourdough baking book"]) {
        await expect(personCard(title).getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
      }
      const source = personCard("Sourdough baking book");
      const claimBefore = await f.mutate((tx) => tx.select().from(claims).where(eq(claims.itemId, f.things["Sourdough baking book"])));
      expect(claimBefore).toHaveLength(1);
      await source.getByRole("link", {name: lists.copy.add, exact: true}).click();
      await expect(page.getByLabel(lists.title, {exact: true})).toHaveValue("Sourdough baking book");
      await expect(page.getByLabel(lists.price, {exact: true})).toHaveValue("24.50");
      await shot(page, `your-person-${language}-copy-form`);
      await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(source).toContainText(lists.copy.onList);
      await expect(source.getByRole("link", {name: lists.copy.seeIt, exact: true})).toHaveAttribute("href", `/${language}/lists/${f.ids.Clover}`);
      await expect(page.getByRole("status").filter({hasText: lists.added})).toBeVisible();
      expect(await f.mutate((tx) => tx.select().from(claims).where(eq(claims.itemId, f.things["Sourdough baking book"])))).toEqual(claimBefore);
      expect((await f.listOf("Clover")).at(-1)).toMatchObject({title: "Sourdough baking book", copiedFromItemId: f.things["Sourdough baking book"]});
      // A viewport capture avoids full-page mobile screenshots repositioning the fixed person-page footer.
      await settled(page);
      await source.scrollIntoViewIfNeeded();
      await page.screenshot({path: test.info().outputPath(`your-person-${language}-saved-copy.png`), animations: "disabled"});
      await page.getByRole("button", {name: ui.undo, exact: true}).click();
      await expect(source.getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
      expect((await f.listOf("Clover")).map(({title}) => title)).toEqual(["Garden gloves"]);
    } finally { await f.close(); }
  });
}

test("copy validation: forged toast URLs and Undo requests cannot remove an unrelated own item", async ({browser}) => {
  const f = await family(browser);
  try {
    const {lists, ui} = en;
    const page = await f.signedIn("Clover");
    const path = `/en/lists/${f.ids.Hazel}`;
    await page.goto(`${path}?done=copied&copy=${f.things["Garden gloves"]}`);
    await settled(page);
    await expect(page.getByRole("status").filter({hasText: lists.added})).toHaveCount(0);
    await expect(page.getByRole("button", {name: ui.undo, exact: true})).toHaveCount(0);
    await shot(page, "forged-copy-toast-suppressed");
    await card(page, "Amazon").getByRole("link", {name: lists.copy.add, exact: true}).click();
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "Amazon")).toContainText(lists.copy.onList);
    const [copied] = (await f.listOf("Clover")).filter(({copiedFromItemId}) => copiedFromItemId === f.things.Amazon);
    const ownBefore = await f.listOf("Clover");
    // A real copy ID on a different source owner's page must not produce an Undo either.
    await page.goto(`/en/lists/${f.ids.Bramble}?done=copied&copy=${copied.id}`);
    await settled(page);
    await expect(page.getByRole("status").filter({hasText: lists.added})).toHaveCount(0);
    await expect(page.getByRole("button", {name: ui.undo, exact: true})).toHaveCount(0);
    await page.goto(`${path}?done=copied&copy=${copied.id}`);
    const undoRequest = page.waitForRequest((request) => request.method() === "POST" && Boolean(request.headers()["next-action"]));
    await page.getByRole("button", {name: ui.undo, exact: true}).click();
    const request = await undoRequest;
    await expect(card(page, "Amazon").getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
    // Replay the observed public Server Action with the unrelated item's ID, keeping its real source.
    const response = await page.request.post(request.url(), {
      headers: {"next-action": request.headers()["next-action"], "content-type": "text/plain;charset=UTF-8", origin: new URL(request.url()).origin},
      data: JSON.stringify([f.ids.Clover, f.things["Garden gloves"], f.things.Amazon]),
    });
    const body = await response.text();
    expect(response.ok()).toBe(true);
    expect(body).toContain('"error":"not-found"');
    expect((await f.listOf("Clover")).map(({id}) => id)).toEqual([ownBefore[0].id]);
    await test.info().attach("forged-undo-response", {body, contentType: "text/plain"});
  } finally { await f.close(); }
});

test("copy validation: missing photo aborts the copy, preserves the draft and permits retry", async ({browser}) => {
  const f = await family(browser);
  let restore: (() => void) | undefined;
  try {
    const {lists} = en;
    const page = await f.signedIn("Clover");
    await page.goto(`/en/lists/${f.ids.Hazel}`);
    await card(page, "A red enamel teapot like this one").getByRole("link", {name: lists.copy.add, exact: true}).click();
    await expect(page.getByLabel(lists.note, {exact: true})).toHaveValue("Saw it at the flea market. Any red one is perfect.");
    await page.getByLabel(lists.note, {exact: true}).fill("Keep my draft after storage trouble");
    const [source] = (await f.listOf("Hazel")).filter(({id}) => id === f.things["A red enamel teapot like this one"]);
    const filename = join(process.env.LIST_PHOTO_DIR!, source.imageKey!);
    const bytes = readFileSync(filename);
    restore = () => writeFileSync(filename, bytes);
    rmSync(filename);
    const before = await f.listOf("Clover");
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(page.getByRole("alert").filter({hasText: lists.feedback["storage-unavailable"]})).toHaveText(lists.feedback["storage-unavailable"]);
    await expect(page.getByLabel(lists.note, {exact: true})).toHaveValue("Keep my draft after storage trouble");
    expect(await f.listOf("Clover")).toEqual(before);
    await shot(page, "photo-storage-failure-draft-preserved");
    restore();
    restore = undefined;
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "A red enamel teapot like this one")).toContainText(lists.copy.onList);
    expect((await f.listOf("Clover")).at(-1)).toMatchObject({note: "Keep my draft after storage trouble", kind: "photo"});
    await shot(page, "photo-storage-retry-succeeded");
  } finally { restore?.(); await f.close(); }
});

test("copy validation: same product links match, while a bare store homepage never hides other gifts", async ({browser}) => {
  const f = await family(browser);
  try {
    const {lists} = en;
    const homepage = "https://www.target.com/?sale=1";
    await f.mutate(async (tx) => {
      await tx.insert(items).values([
        {familyId: f.familyId, ownerId: f.ids.Clover, kind: "link", title: "Already wanted coffee", url: "https://www.target.com/p/pour-over/-/A-1", store: "Target", position: 1},
        {familyId: f.familyId, ownerId: f.ids.Clover, kind: "link", title: "Gift card", url: homepage, store: "Target", position: 2},
        {familyId: f.familyId, ownerId: f.ids.Hazel, kind: "link", title: "Shop scarf", url: homepage, store: "Target", position: 4},
        {familyId: f.familyId, ownerId: f.ids.Hazel, kind: "link", title: "Shop mittens", url: homepage, store: "Target", position: 5},
      ]);
    });
    const page = await f.signedIn("Clover");
    const path = `/en/lists/${f.ids.Hazel}`;
    await page.goto(path);
    await expect(card(page, "Pour-over coffee set")).toContainText(lists.copy.onList);
    await expect(card(page, "Pour-over coffee set").getByRole("link", {name: lists.copy.add, exact: true})).toHaveCount(0);
    await page.goto(`${path}/items/${f.things["Pour-over coffee set"]}/copy`);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    for (const title of ["Shop scarf", "Shop mittens"]) {
      await expect(card(page, title).getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
    }
    await card(page, "Shop scarf").getByRole("link", {name: lists.copy.add, exact: true}).click();
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "Shop scarf")).toContainText(lists.copy.onList);
    await expect(card(page, "Shop mittens").getByRole("link", {name: lists.copy.add, exact: true})).toBeVisible();
    await shot(page, "product-link-match-homepage-exception");
  } finally { await f.close(); }
});

test("copy validation: fields and replacement photo save independently and a source deletion preserves the copied photo", async ({browser}) => {
  test.setTimeout(90_000);
  const f = await family(browser);
  try {
    const {lists} = en;
    const page = await f.signedIn("Clover");
    const sourcePath = `/en/lists/${f.ids.Hazel}`;
    await page.goto(sourcePath);
    await card(page, "Pour-over coffee set").getByRole("link", {name: lists.copy.add, exact: true}).click();
    await page.getByLabel(lists.title, {exact: true}).fill("My green coffee set");
    await page.getByLabel(lists.price, {exact: true}).fill("41.25");
    await page.getByLabel(lists.note, {exact: true}).fill("Prefer green");
    const replacement = await sharp({create: {width: 240, height: 240, channels: 3, background: "#159447"}}).png().toBuffer();
    await page.locator('input[type="file"]').setInputFiles({name: "green-coffee.png", mimeType: "image/png", buffer: replacement});
    await expect(page.locator("form img")).toHaveAttribute("src", /^blob:/);
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "Pour-over coffee set")).toContainText(lists.copy.onList);
    const own = (await f.listOf("Clover")).at(-1)!;
    expect(own).toMatchObject({title: "My green coffee set", price: "41.25", note: "Prefer green", url: "https://www.target.com/p/pour-over/-/A-1"});
    await card(page, "A red enamel teapot like this one").getByRole("link", {name: lists.copy.add, exact: true}).click();
    await page.getByRole("button", {name: lists.copy.title, exact: true}).click();
    await expect(card(page, "A red enamel teapot like this one")).toContainText(lists.copy.onList);
    await page.goto(`/en/lists/${f.ids.Clover}`);
    const copiedPhoto = card(page, "A red enamel teapot like this one").locator("img");
    await expect.poll(() => copiedPhoto.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    const imageUrl = await copiedPhoto.getAttribute("src");
    const before = await (await page.request.get(imageUrl!)).body();
    const greenUrl = await card(page, "My green coffee set").locator("img").getAttribute("src");
    const pixels = await sharp(await (await page.request.get(greenUrl!)).body()).resize(1, 1).raw().toBuffer();
    expect(pixels[1]).toBeGreaterThan(pixels[0] + 70);

    const hazel = await f.signedIn("Hazel");
    await hazel.goto(sourcePath);
    const edit = () => hazel.getByRole("link", {name: lists.editNamedItem.replace("{title}", "A red enamel teapot like this one"), exact: true});
    await edit().click();
    let sheet = hazel.getByRole("dialog", {name: lists.editItem});
    await sheet.getByLabel(lists.note, {exact: true}).fill("The source now asks for blue");
    await sheet.getByRole("button", {name: lists.saveItem, exact: true}).click();
    await expect(sheet).toHaveCount(0);
    await page.reload();
    await expect(card(page, "A red enamel teapot like this one")).toContainText("Saw it at the flea market. Any red one is perfect.");
    await edit().click();
    sheet = hazel.getByRole("dialog", {name: lists.editItem});
    await sheet.getByRole("button", {name: lists.deleteItem, exact: true}).click();
    await expect.poll(async () => (await f.listOf("Hazel")).some(({id}) => id === f.things["A red enamel teapot like this one"]), {timeout: 12_000}).toBe(false);
    await page.reload();
    await expect(card(page, "A red enamel teapot like this one")).toBeVisible();
    const after = await page.request.get(imageUrl!);
    expect(after.ok()).toBe(true);
    expect(await after.body()).toEqual(before);
    await shot(page, "independent-copies-after-source-deletion");
  } finally { await f.close(); }
});
