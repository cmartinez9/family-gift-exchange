import {randomUUID} from "node:crypto";
import {expect, test, type Browser, type Page} from "@playwright/test";
import {and, eq, sql} from "drizzle-orm";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {audit, claims, exchanges, families, items, outbox, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {todayInExchangeCalendar} from "../../src/server/messages/calendar";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

test.use({viewport: {width: 390, height: 844}, reducedMotion: "reduce"});

async function capture(page: Page, label: string) {
  const path = test.info().outputPath(`${label}.png`);
  await page.screenshot({path, fullPage: true});
  await test.info().attach(label, {path, contentType: "image/png"});
}

async function family(browser: Browser) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const ids: string[] = Array.from({length: 4}, () => randomUUID());
  const names = ["Cedar", "Lucia", "Sofia", "Birch"];
  const giftDay = todayInExchangeCalendar(new Date());
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  await database.db.insert(families).values({id: familyId, name: "Closure regression family"});
  await database.db.insert(people).values(ids.map((id, index) => ({familyId, id,
    displayName: names[index], language: index === 1 || index === 2 ? "es" as const : "en" as const,
    role: index === 0 ? "organizer" as const : "member" as const})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "First season", giftDay, status: "open"});
  // The organizer has no claims and sits out; only Lucia is taking part.
  await database.db.insert(participants).values(ids.map((personId, index) => ({familyId, exchangeId, personId,
    status: index === 1 ? "in" as const : "out" as const})));
  await database.db.insert(items).values(ids.map((ownerId) => ({familyId, ownerId, kind: "note" as const, title: "Winter puzzle"})));
  async function device(index: number) {
    const token = secret();
    const session = await runForFamily(database.db, familyId,
      (tx) => createSession(tx, familyId, ids[index], digest(token), "iphone", new Date()));
    const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true,
      hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
    contexts.push(context);
    const url = new URL(test.info().project.use.baseURL!).origin;
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-family", value: familyId, url, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
    return context.newPage();
  }
  return {database, familyId, exchangeId, ids, giftDay, device, async close() {
    await Promise.all(contexts.map((context) => context.close()));
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

async function close(page: Page, id: string, name: string) {
  await page.goto(`/en/exchanges/${id}/manage`);
  await page.getByRole("button", {name: en.draw.close, exact: true}).click();
  await page.getByRole("dialog").getByRole("button", {name: en.season.closeConfirm.replace("{name}", name), exact: true}).click();
  await expect(page.getByRole("heading", {name: en.season.wrapTitle, exact: true})).toBeVisible();
}

test("a sitting-out buyer loses marks with notice, the sitting-out closer is told, and new claim changes still reach Home", async ({browser}) => {
  const f = await family(browser);
  try {
    const organizer = await f.device(0), owner = await f.device(1), buyer = await f.device(2);
    const list = `/en/lists/${f.ids[1]}`;
    await buyer.goto(list);
    await buyer.getByRole("button", {name: en.lists.claim, exact: true}).click();
    await expect(buyer.getByRole("article", {name: "Winter puzzle"})).toHaveAttribute("aria-busy", "false");
    await buyer.goto("/en/lists/getting");
    for (const label of [en.lists.bought, en.lists.wrapped]) {
      await buyer.getByLabel(label, {exact: true}).check();
      await expect(buyer.getByLabel(label, {exact: true})).toBeEnabled();
      await expect(buyer.getByLabel(label, {exact: true})).toBeChecked();
    }
    await capture(buyer, "sitting-out-buyer-before-close");
    await close(organizer, f.exchangeId, "First season");
    expect(await f.database.db.select().from(claims).where(eq(claims.familyId, f.familyId))).toEqual([]);
    const notices = await f.database.db.select({personId: outbox.personId, language: outbox.language})
      .from(outbox).where(and(eq(outbox.familyId, f.familyId), eq(outbox.template, "exchange-closed")));
    expect(notices.map(({personId}) => personId).sort()).toEqual(f.ids.slice(0, 3).sort());
    for (const [page, messages, locale] of [[organizer, en, "en"], [buyer, es, "es"]] as const) {
      await page.goto(`/${locale}/notifications`);
      await expect(page.getByText(messages.notify.templates["exchange-closed"].body, {exact: true})).toBeVisible();
      await capture(page, `close-notice-${locale}-sitting-out`);
    }
    await buyer.goto("/en/lists/getting");
    await expect(buyer.getByText(en.lists.emptyGetting, {exact: true})).toBeVisible();
    await capture(buyer, "getting-cleared-after-close");
    await owner.goto(list);
    await expect(owner.getByRole("article", {name: "Winter puzzle", exact: true})).toBeVisible();
    await expect(owner.getByText(en.lists.someone, {exact: true})).toHaveCount(0);

    // Wishlist claims remain useful for birthdays after the exchange is closed.
    await buyer.goto(list);
    await buyer.getByRole("button", {name: en.lists.claim, exact: true}).click();
    await expect(buyer.getByRole("article", {name: "Winter puzzle"})).toHaveAttribute("aria-busy", "false");
    await owner.getByRole("link", {name: en.lists.editNamedItem.replace("{title}", "Winter puzzle"), exact: true}).click();
    await owner.getByLabel(en.lists.title, {exact: true}).fill("Birthday puzzle");
    await owner.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await expect(owner.getByRole("article", {name: "Birthday puzzle", exact: true})).toBeVisible();
    await buyer.goto("/en");
    await expect(buyer.locator("[data-season='closed']")).toBeVisible();
    await expect(buyer.getByText(es.notify.templates["claimed-item-changed"].title, {exact: true})).toBeVisible();
    await capture(buyer, "post-close-claim-change-home");
    await test.info().attach("close-notice-routing", {body: JSON.stringify(notices.map(({personId, language}) => ({
      person: ["Cedar (closer, sitting out)", "Lucia (participant)", "Sofia (buyer, sitting out)", "Birch (sitting out, no claims)"][f.ids.indexOf(personId)], language,
    })), null, 2), contentType: "application/json"});
  } finally { await f.close(); }
});

test("Home follows close time when a replacement season shares gift day and has a lower UUID", async ({browser}) => {
  const f = await family(browser);
  try {
    // A pre-change history record has a later gift day but no durable close event.
    await f.database.db.insert(exchanges).values({familyId: f.familyId, name: "Legacy season", status: "closed", giftDay: "2099-12-24"});
    const organizer = await f.device(0);
    await close(organizer, f.exchangeId, "First season");
    await organizer.goto("/en");
    await expect(organizer.locator("[data-season='closed']")).toHaveAttribute("href", `/en/exchanges/${f.exchangeId}`);
    await organizer.goto("/en/exchanges/new");
    await organizer.getByLabel(en.draw.name, {exact: true}).fill("Replacement season");
    await organizer.getByLabel(en.draw.giftDay, {exact: true}).fill(f.giftDay);
    await organizer.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
    await expect(organizer.getByRole("heading", {name: en.draw.setup.peopleTitle, exact: true})).toBeVisible();
    const [replacement] = await f.database.db.select().from(exchanges).where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.name, "Replacement season")));
    expect(replacement.id < f.exchangeId).toBe(true);
    await organizer.goto("/en");
    await expect(organizer.locator("[data-season='closed']")).toHaveCount(0);
    await close(organizer, replacement.id, "Replacement season");
    await organizer.goto("/en");
    const closed = organizer.locator("[data-season='closed']");
    await expect(closed).toContainText(en.season.wrapLead.replace("{name}", "Replacement season"));
    await expect(closed).toHaveAttribute("href", `/en/exchanges/${replacement.id}`);
    await capture(organizer, "latest-closed-season-home");
    await closed.click();
    await expect(organizer.getByText(en.season.wrapLead.replace("{name}", "Replacement season"), {exact: true})).toBeVisible();
    await capture(organizer, "latest-closed-season-wrap");
    const records = await f.database.db.select({target: audit.target, at: audit.at}).from(audit)
      .where(and(eq(audit.familyId, f.familyId), eq(audit.action, "exchange.closed"))).orderBy(audit.at);
    expect(records.map(({target}) => target)).toEqual([f.exchangeId, replacement.id]);
    await test.info().attach("durable-close-order", {body: JSON.stringify(records, null, 2), contentType: "application/json"});
  } finally { await f.close(); }
});

test("Home retains gift-day and UUID ordering for legacy closures with no close audit", async ({browser}) => {
  const f = await family(browser);
  try {
    await f.database.db.update(exchanges).set({status: "closed", giftDay: null})
      .where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    const expected = "00000000-0000-4000-8000-000000000002";
    await f.database.db.insert(exchanges).values([
      {familyId: f.familyId, id: "00000000-0000-4000-8000-000000000001", name: "Earlier legacy closure", status: "closed", giftDay: f.giftDay},
      {familyId: f.familyId, id: expected, name: "Latest legacy closure", status: "closed", giftDay: f.giftDay},
      {familyId: f.familyId, name: "Older gift day", status: "closed", giftDay: "2000-12-24"},
    ]);
    const organizer = await f.device(0);
    await organizer.goto("/en");
    const closed = organizer.locator("[data-season='closed']");
    await expect(closed).toHaveAttribute("href", `/en/exchanges/${expected}`);
    await expect(closed).toContainText(en.season.wrapLead.replace("{name}", "Latest legacy closure"));
    await capture(organizer, "legacy-closed-season-home");
  } finally { await f.close(); }
});

test("closing from setup warns early and keeps marks until its notice can be saved", async ({browser}) => {
  const f = await family(browser);
  const trigger = `close_notice_failure_${randomUUID().replaceAll("-", "")}`;
  try {
    const future = new Date(Date.parse(f.giftDay) + 25 * 86_400_000).toISOString().slice(0, 10);
    await f.database.db.update(exchanges).set({status: "setup", giftDay: future})
      .where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    const buyer = await f.device(2), organizer = await f.device(0);
    await buyer.goto(`/en/lists/${f.ids[1]}`);
    await buyer.getByRole("button", {name: en.lists.claim, exact: true}).click();
    await expect(buyer.getByRole("article", {name: "Winter puzzle"})).toHaveAttribute("aria-busy", "false");
    await buyer.goto("/en/lists/getting");
    await buyer.getByLabel(en.lists.bought, {exact: true}).check();
    await expect(buyer.getByLabel(en.lists.bought, {exact: true})).toBeEnabled();
    const before = await f.database.db.select().from(claims).where(eq(claims.familyId, f.familyId));
    expect(before[0].boughtAt).not.toBeNull();
    await f.database.db.execute(sql.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.family_id = '${f.familyId}'::uuid AND NEW.template = 'exchange-closed'
      THEN RAISE EXCEPTION 'Local test notice outage'; END IF; RETURN NEW; END; $$`));
    await f.database.db.execute(sql.raw(`CREATE TRIGGER ${trigger} BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION ${trigger}()`));
    await organizer.goto(`/en/exchanges/${f.exchangeId}/manage`);
    await expect(organizer.getByText(en.draw.setup.progress.replace("{step}", "1").replace("{total}", "5"), {exact: true})).toBeVisible();
    await organizer.getByRole("button", {name: en.draw.close, exact: true}).click();
    const dialog = organizer.getByRole("dialog");
    const confirm = dialog.getByRole("button", {name: en.season.closeConfirm.replace("{name}", "First season"), exact: true});
    await expect(dialog.getByRole("button", {name: en.season.closeAnyway, exact: true})).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await capture(organizer, "setup-early-close-warning");
    await dialog.getByRole("button", {name: en.season.notYet, exact: true}).click();
    await organizer.getByRole("button", {name: en.draw.close, exact: true}).click();
    await dialog.getByRole("button", {name: en.season.closeAnyway, exact: true}).click();
    await confirm.click();
    await expect(dialog.getByRole("alert")).toHaveText(en.draw.errors.unavailable);
    expect(await f.database.db.select().from(claims).where(eq(claims.familyId, f.familyId))).toEqual(before);
    const [exchange] = await f.database.db.select().from(exchanges).where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    expect(exchange.status).toBe("setup");
    expect(await f.database.db.select().from(audit).where(eq(audit.familyId, f.familyId))).toEqual([]);
    expect(await f.database.db.select().from(outbox).where(and(eq(outbox.familyId, f.familyId), eq(outbox.template, "exchange-closed")))).toEqual([]);
    await capture(organizer, "close-notice-outage-keeps-season-open");
    await f.database.db.execute(sql.raw(`DROP TRIGGER ${trigger} ON outbox`));
    await confirm.click();
    await expect(organizer.getByRole("heading", {name: en.season.wrapTitle, exact: true})).toBeVisible();
    expect(await f.database.db.select().from(claims).where(eq(claims.familyId, f.familyId))).toEqual([]);
    await test.info().attach("close-atomicity", {body: JSON.stringify({failedClose: {status: exchange.status,
      boughtMarkRetained: Boolean(before[0].boughtAt), closeAudit: false, closeNotice: false}, retry: "closed and marks cleared"}),
    contentType: "application/json"});
  } finally {
    await f.database.db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${trigger} ON outbox`));
    await f.database.db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${trigger}()`));
    await f.close();
  }
});

test("bilingual chat topics keep each edited language in the prepared share message", async ({browser}) => {
  const f = await family(browser);
  try {
    const organizer = await f.device(0);
    await organizer.goto("/en/family/group-chat");
    for (const topic of ["wishlists", "draw", "giftDay"] as const) {
      await organizer.getByText(en.notify.groupChat.chip[topic], {exact: true}).click();
      const english = organizer.getByRole("region", {name: en.notify.groupChat.topic[topic], exact: true});
      const spanish = organizer.getByRole("region", {name: es.notify.groupChat.topic[topic], exact: true});
      await expect(english).toContainText(en.notify.groupChat[topic].split("{address}")[0].trim());
      await expect(spanish).toContainText(es.notify.groupChat[topic].split("{address}")[0].trim());
      const prepared = new URL((await organizer.getByRole("link", {name: en.notify.groupChat.whatsapp, exact: true}).getAttribute("href"))!).searchParams.get("text")!;
      expect(prepared).toBe(`${await english.locator("p").innerText()}\n\n${await spanish.locator("p").innerText()}`);
    }
    const spanish = organizer.getByRole("region", {name: es.notify.groupChat.topic.giftDay, exact: true});
    await spanish.getByRole("button", {name: en.notify.groupChat.edit, exact: true}).click();
    await spanish.getByLabel(en.notify.groupChat.field, {exact: true}).fill("¡Nos vemos mañana! Mensaje editado en español.");
    await spanish.getByRole("button", {name: en.notify.groupChat.doneEditing, exact: true}).click();
    const english = organizer.getByRole("region", {name: en.notify.groupChat.topic.giftDay, exact: true});
    const prepared = new URL((await organizer.getByRole("link", {name: en.notify.groupChat.whatsapp, exact: true}).getAttribute("href"))!).searchParams.get("text")!;
    expect(prepared).toBe(`${await english.locator("p").innerText()}\n\n¡Nos vemos mañana! Mensaje editado en español.`);
    for (const [region, language] of [[english, "en"], [spanish, "es"]] as const) {
      const path = test.info().outputPath(`bilingual-gift-day-${language}.png`);
      await region.screenshot({path});
      await test.info().attach(`bilingual-gift-day-${language}`, {path, contentType: "image/png"});
    }
    await test.info().attach("prepared-bilingual-share-message", {body: prepared, contentType: "text/plain"});
  } finally { await f.close(); }
});

for (const locale of ["en", "es"] as const) {
  test(`a new organizer reaches setup step 1 after declining Face ID (${locale})`, async ({page}) => {
    const messages = locale === "en" ? en : es;
    const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
    let familyId: string | undefined;
    try {
      await page.goto(`/${locale}/start`);
      await page.getByLabel(messages.auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
      await page.getByLabel(messages.auth.familyName).fill(`Setup start ${randomUUID().slice(0, 8)}`);
      await page.getByLabel(messages.auth.yourName).fill("Cedar");
      await page.getByLabel(messages.auth.pin, {exact: true}).fill("4268");
      await page.getByLabel(messages.auth.confirmPin).fill("4268");
      await page.getByRole("button", {name: messages.auth.createFamily, exact: true}).click();
      await expect(page).toHaveURL(/\/face-id\?setup=1$/);
      familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
      await expect(page.getByRole("heading", {name: messages.getIn.face.title, exact: true})).toBeVisible();
      await page.getByRole("link", {name: messages.auth.notNow, exact: true}).click();
      await expect(page.getByText(messages.draw.setup.progress.replace("{step}", "1").replace("{total}", "5"), {exact: true})).toBeVisible();
      await expect(page.getByRole("heading", {name: messages.draw.setup.exchangeTitle, exact: true})).toBeVisible();
      const [exchange] = await database.db.select().from(exchanges).where(eq(exchanges.familyId, familyId));
      expect(exchange.status).toBe("setup");
      await capture(page, `new-family-step-one-${locale}`);
    } finally {
      if (familyId) await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    }
  });
}

test("Face ID setup errors during a real draw database outage and retries to step 1", async ({browser}) => {
  // Opt in only against a dedicated local draw login, with one worker: changing
  // its membership deliberately makes the product's real draw query fail.
  const role = process.env.E2E_FAULT_DRAW_ROLE;
  test.skip(!role, "Provide a dedicated local draw login via E2E_FAULT_DRAW_ROLE and use --workers=1");
  const f = await family(browser);
  try {
    await f.database.db.update(exchanges).set({status: "setup"}).where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    const organizer = await f.device(0);
    await f.database.db.execute(sql`REVOKE fge_draw FROM ${sql.identifier(role!)}`);
    try {
      const response = await organizer.goto("/en/face-id?setup=1");
      expect(response?.status()).toBe(500);
      await expect(organizer.getByRole("link", {name: en.auth.notNow, exact: true})).toHaveCount(0);
      await capture(organizer, "face-id-draw-outage-error");
    } finally {
      await f.database.db.execute(sql`GRANT fge_draw TO ${sql.identifier(role!)}`);
    }
    await organizer.reload();
    await expect(organizer.getByRole("heading", {name: en.getIn.face.title, exact: true})).toBeVisible();
    await organizer.getByRole("link", {name: en.auth.notNow, exact: true}).click();
    await expect(organizer.getByText(en.draw.setup.progress.replace("{step}", "1").replace("{total}", "5"), {exact: true})).toBeVisible();
    await capture(organizer, "face-id-draw-outage-recovered-step-one");
  } finally { await f.close(); }
});
