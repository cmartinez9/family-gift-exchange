import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type Browser, type Page, type TestInfo} from "@playwright/test";
import {and, eq, sql} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, outbox, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {hashPin} from "../../src/server/auth/pin";
import {authEvents, personalKeys, pinCredentials, pinResetRequests} from "../../src/server/auth/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, openText, sealText} from "../../src/server/draw/sealing";
import {runNotificationCron} from "../helpers/notification-cron";
import {openPerson} from "../helpers/open-person";
import {passEarlyClose} from "../helpers/close-season";
import {openKey, signInWithPin, typePin} from "../helpers/pin-pad";
import {answerOnBoard, askOnBoard} from "../helpers/ask-on-board";

test.setTimeout(120_000);
const evidence = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, info: TestInfo, name: string) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const path = evidence ? `${evidence}/${name}.png` : info.outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: true, animations: "disabled"});
  await info.attach(name, {path, contentType: "image/png"});
}
async function record(info: TestInfo, name: string, data: unknown) {
  const body = JSON.stringify(data, null, 2);
  if (evidence) writeFileSync(`${evidence}/${name}.json`, body);
  await info.attach(name, {body, contentType: "application/json"});
}

// Only starting roster, sealed draw and signed-in devices are fixtures. All
// requests, reminders, key issuance, questions and repairs use the real app.
async function family(browser: Browser, unjoined = false) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID(), exchangeId = randomUUID();
  const ids: string[] = Array.from({length: 6}, () => randomUUID());
  const names = ["Elena", "Marco", "Ana", "Beto", "Leo", "Diego"];
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const pairs = new Map(ids.map((id, i) => [id, ids[(i + 1) % ids.length]]));
  await database.db.insert(families).values({id: familyId, name: "Organizer QA family"});
  await database.db.insert(people).values(ids.map((id, i) => ({familyId, id, displayName: names[i], language: i % 2 ? "es" as const : "en" as const, role: i === 0 ? "organizer" as const : "member" as const})));
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values((unjoined ? ids.slice(0, 1) : ids).map(personId => ({familyId, personId, pinHash})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-25", giftTime: "18:00", place: "Winter Hall", listDeadline: "2026-12-20", budgetAmount: "25", status: "drawn", drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, pairs)});
  await database.db.insert(participants).values(ids.map(personId => ({familyId, exchangeId, personId, status: "in" as const})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId, roster: ids.map(id => ({id, householdId: null, helperId: null})), keepApart: []});
  await database.db.insert(assignments).values([...pairs].map(([giverId, recipientId]) => ({familyId, exchangeId, giverId, version: 1, recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, recipientId)})));
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  async function device(index?: number) {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
    contexts.push(context);
    if (index !== undefined) {
      const token = secret();
      const session = await runForFamily(database.db, familyId, tx => createSession(tx, familyId, ids[index], digest(token), "iphone", new Date()));
      const origin = `https://localhost:${process.env.E2E_PORT || "3100"}`;
      await context.addCookies([{name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"}, {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"}]);
    }
    return context.newPage();
  }
  return {database, familyId, exchangeId, ids, names, pairs, key, device,
    member: `/en/exchanges/${exchangeId}`, manage: `/en/exchanges/${exchangeId}/manage`,
    notices: () => database.db.select().from(outbox).where(eq(outbox.familyId, familyId)),
    keys: () => database.db.select().from(personalKeys).where(eq(personalKeys.familyId, familyId)),
    events: () => database.db.select().from(authEvents).where(eq(authEvents.familyId, familyId)),
    async close() {await Promise.allSettled(contexts.map(c => c.close())); await database.db.delete(families).where(eq(families.id, familyId)); await database.close();},
  };
}
type Family = Awaited<ReturnType<typeof family>>;
async function ask(f: Family, page: Page, recipient: number, locale: "en" | "es" = "en") {
  const m = locale === "en" ? en : es;
  await page.goto(f.member.replace("/en/", `/${locale}/`));
  await openPerson(page);
  await expect(page.getByRole("link", {name: m.draw.person.askForIdeas.replace("{name}", f.names[recipient]), exact: true})).toBeVisible();
  await askOnBoard(page, locale, f.names[recipient], {text: "Would you like blue ribbons? Private question text."});
}

test("F2: an earlier list nudge cannot suppress the open-person reminder; repeat is truthful and private", async ({browser, request}, info) => {
  const f = await family(browser);
  try {
    const organizer = await f.device(0), member = await f.device(1), opened = await f.device(2);
    await opened.goto(f.member); await openPerson(opened);
    await organizer.goto(`${f.manage}/people`);
    await organizer.getByRole("button", {name: "Nudge Marco", exact: true}).click();
    await expect(organizer.getByText("Marco will get a nudge", {exact: true})).toBeVisible();
    await organizer.getByRole("button", {name: en.draw.season.remindUnopened, exact: true}).click();
    await expect(organizer.getByText(en.draw.season.unopenedNudgeSent, {exact: true})).toBeVisible();
    await shot(organizer, info, "f2-reminders-sent");
    expect((await runNotificationCron(request)).status()).toBe(204);
    const notices = await f.notices();
    expect(notices.filter(n => n.personId === f.ids[1]).map(n => n.template).sort()).toEqual(["list-sizes-nudge", "person-nudge"]);
    expect(notices.filter(n => n.personId === f.ids[2] && n.template === "person-nudge")).toEqual([]);
    await member.goto("/es/notifications");
    await expect(member.getByRole("heading", {name: es.notify.templates["person-nudge"].title, exact: true})).toBeVisible();
    await expect(member.getByRole("heading", {name: es.notify.templates["list-sizes-nudge"].title, exact: true})).toBeVisible();
    await expect(member.getByRole("main")).not.toContainText("Elena");
    await shot(member, info, "f2-both-notices-es");
    for (const [locale, m] of [["en", en], ["es", es]] as const) {
      await organizer.goto(`${f.manage}/people`.replace("/en/", `/${locale}/`));
      await organizer.getByRole("button", {name: m.draw.season.remindUnopened, exact: true}).click();
      await expect(organizer.getByText(m.draw.season.unopenedNudgeAlready, {exact: true})).toBeVisible();
      await shot(organizer, info, `f2-already-sent-${locale}`);
    }
    expect(await f.notices()).toHaveLength(notices.length);
    await record(info, "f2-persisted-notices", notices.map(n => ({recipient: f.names[f.ids.indexOf(n.personId!)], template: n.template, language: n.language, dedupeKey: n.dedupeKey, requesterName: n.requesterName, status: n.status})));
  } finally {await f.close();}
});

test("F9: repeatedly reopening and marking a sent key keeps one working key and one pair of security notices", async ({browser}, info) => {
  const f = await family(browser, true);
  try {
    const page = await f.device(0);
    const row = page.locator(`#member-${f.ids[5]}`);
    await page.goto("/en/family/keys");
    await row.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
    await expect(row.getByRole("button", {name: en.auth.markSent, exact: true})).toBeVisible();
    const code = await row.getByText(/^Your key code is/).textContent();
    const first = (await f.keys())[0];
    for (let i = 0; i < 4; i++) {
      await row.getByRole("button", {name: en.auth.markSent, exact: true}).click();
      await expect(row.getByText(en.auth.feedback.sent, {exact: true})).toBeVisible();
      await page.reload();
      await row.getByRole("button", {name: en.draw.keys.sendAgain, exact: true}).click();
      await expect(row.getByText(en.draw.keys.sameKey.replace("{name}", "Diego"), {exact: true})).toBeVisible();
      expect(await row.getByText(/^Your key code is/).textContent()).toBe(code);
    }
    expect(await f.keys()).toHaveLength(1);
    expect((await f.events()).map(e => e.kind).sort()).toEqual(["keyPrepared", "keySent"]);
    await shot(page, info, "f9-reopened-same-key");
    const url = await row.locator("p").evaluateAll(nodes => nodes.map(n => n.textContent).join(" ").match(/https:\/\/localhost:\d+\/es\/key\/[A-Za-z0-9_~-]+/)?.[0]);
    expect(url).toBeTruthy();
    const recipient = await f.device();
    await openKey(recipient, url!, "7392", "es");
    expect((await f.keys())[0]).toMatchObject({id: first.id});
    expect((await f.keys())[0].usedAt).not.toBeNull();
    await recipient.goto("/es/account/notices");
    await shot(recipient, info, "f9-recipient-security-notices");
    await record(info, "f9-key-reuse-state", {originalId: first.id, keys: (await f.keys()).map(k => ({id: k.id, used: !!k.usedAt, revoked: !!k.revokedAt, sent: !!k.sentAt})), events: (await f.events()).map(e => ({kind: e.kind, keyId: e.keyId}))});
  } finally {await f.close();}
});

test("F9 boundary: QR reuse continues with four minutes left; expiry and explicit replacement create fresh keys", async ({browser}, info) => {
  const f = await family(browser, true);
  try {
    const page = await f.device(0), row = page.locator(`#member-${f.ids[5]}`);
    await page.goto("/en/family/keys");
    await row.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
    await row.getByRole("button", {name: en.auth.showQr, exact: true}).click();
    await expect(row.getByRole("img", {name: en.auth.keyQr})).toBeVisible();
    const qr = (await f.keys()).find(k => k.kind === "qr")!;
    await f.database.db.update(personalKeys).set({createdAt: new Date(Date.now() - 6 * 60_000), expiresAt: new Date(Date.now() + 4 * 60_000)}).where(eq(personalKeys.id, qr.id));
    await row.getByRole("button", {name: en.auth.showQr, exact: true}).click();
    await expect(row.getByText(en.draw.keys.sameKey.replace("{name}", "Diego"), {exact: true})).toBeVisible();
    expect((await f.keys()).filter(k => k.kind === "qr")).toHaveLength(1);
    await shot(page, info, "f9-qr-valid-near-expiry");
    await f.database.db.update(personalKeys).set({expiresAt: new Date(Date.now() - 1000)}).where(eq(personalKeys.id, qr.id));
    await row.getByRole("button", {name: en.auth.showQr, exact: true}).click();
    await expect(row.getByText(en.draw.keys.sameKey.replace("{name}", "Diego"), {exact: true})).toHaveCount(0);
    expect((await f.keys()).filter(k => k.kind === "qr")).toHaveLength(2);
    await row.getByRole("button", {name: en.auth.showQr, exact: true}).click();
    await expect(row.getByRole("button", {name: en.draw.keys.replaceKey, exact: true})).toBeVisible();
    const before = (await f.keys()).find(k => k.kind === "qr" && k.id !== qr.id)!;
    await row.getByRole("button", {name: en.draw.keys.replaceKey, exact: true}).click();
    await expect(row.getByRole("button", {name: en.draw.keys.replaceKey, exact: true})).toHaveCount(0);
    const after = await f.keys();
    expect(after.filter(k => k.kind === "qr")).toHaveLength(3);
    expect(after.find(k => k.id === before.id)?.revokedAt).not.toBeNull();
    await record(info, "f9-expiry-replacement-state", after.map(k => ({id: k.id, kind: k.kind, expiresAt: k.expiresAt, revoked: !!k.revokedAt})));
  } finally {await f.close();}
});

test("F11: a locked-out member's PIN request outranks questions and the empty list, and stays beside the closed wrap", async ({browser}, info) => {
  const f = await family(browser);
  try {
    const organizer = await f.device(0), giver = await f.device(5), locked = await f.device(), other = await f.device(2);
    await ask(f, giver, 0);
    await organizer.goto("/en");
    await expect(organizer.getByRole("heading", {name: en.homeScreen.questionTitle, exact: true})).toBeVisible();
    await locked.goto(`/en/sign-in?family=${f.familyId}&all=1`);
    await locked.getByRole("link", {name: "Marco", exact: true}).click();
    for (let i = 0; i < 5; i++) {
      await typePin(locked, "1111");
      if (i < 4) await expect(locked.getByRole("main").getByRole("alert")).toContainText(`${4 - i} more tr`);
    }
    await expect(locked.getByRole("heading", {name: "Let's take a break", exact: true})).toBeVisible();
    await locked.getByRole("button", {name: "Ask Elena for a new PIN", exact: true}).click();
    await expect(locked.getByRole("main").getByRole("status")).toContainText("Elena has been asked");
    for (const [locale, title, button] of [["en", "Marco asked for a new PIN", "Send Marco a new key"], ["es", "Marco pidió un PIN nuevo", "Enviarle una llave nueva a Marco"]]) {
      await organizer.goto(`/${locale}`);
      await expect(organizer.getByRole("heading", {name: title, exact: true})).toBeVisible();
      await expect(organizer.getByRole("heading", {name: locale === "en" ? en.homeScreen.questionTitle : es.homeScreen.questionTitle, exact: true})).toHaveCount(0);
      await shot(organizer, info, `f11-home-reset-priority-${locale}`);
      await organizer.getByRole("link", {name: button, exact: true}).click();
      await expect(organizer).toHaveURL(new RegExp(`/family/keys#member-${f.ids[1]}$`));
      await expect(organizer.locator(`#member-${f.ids[1]}`).getByRole("button", {name: locale === "en" ? en.auth.resetPin : es.auth.resetPin, exact: true})).toBeVisible();
    }
    await other.goto("/en");
    await expect(other.getByRole("main")).not.toContainText("Marco asked");
    await organizer.goto(f.manage);
    await organizer.getByRole("button", {name: en.draw.close, exact: true}).click();
    const closing = organizer.getByRole("dialog");
    await passEarlyClose(closing);
    await closing.getByRole("button", {name: en.season.closeConfirm.replace("{name}", "Christmas 2026"), exact: true}).click();
    await expect(organizer.getByRole("heading", {name: en.season.wrapTitle, exact: true})).toBeVisible();
    for (const [locale, messages, title] of [["en", en, "Marco asked for a new PIN"], ["es", es, "Marco pidió un PIN nuevo"]] as const) {
      await organizer.goto(`/${locale}`);
      await expect(organizer.locator("[data-season='closed']")).toContainText(messages.season.wrapTitle);
      await expect(organizer.getByRole("heading", {name: title, exact: true})).toBeVisible();
      await expect(organizer.getByRole("heading", {name: messages.homeScreen.questionTitle, exact: true})).toHaveCount(0);
      await shot(organizer, info, `f11-closed-home-retains-reset-${locale}`);
    }
    await record(info, "f11-persisted-request", {requests: (await f.database.db.select().from(pinResetRequests).where(eq(pinResetRequests.familyId, f.familyId))).map(r => ({person: f.names[f.ids.indexOf(r.personId)], pending: !r.answeredAt})), noticeRecipients: (await f.notices()).filter(n => n.template === "pin-reset-request").map(n => f.names[f.ids.indexOf(n.personId!)])});
  } finally {await f.close();}
});

test("F11 boundary: assigning a helper removes an unjoined person's pending reset from Home", async ({browser}, info) => {
  const f = await family(browser, true);
  try {
    // Start before the draw, when helpers can still be assigned.
    await f.database.db.update(exchanges).set({status: "setup", drawVersion: 0, seal: null}).where(eq(exchanges.id, f.exchangeId));
    const organizer = await f.device(0), guest = await f.device();
    await guest.goto(`/en/sign-in?family=${f.familyId}&person=${f.ids[1]}`);
    await guest.getByRole("button", {name: "Ask Elena for help", exact: true}).click();
    await guest.getByRole("dialog", {name: "Who needs help?"}).getByRole("button", {name: "Marco", exact: true}).click();
    await expect(guest.getByRole("status").filter({hasText: "Elena"})).toContainText("Elena has been asked");
    await organizer.goto("/en");
    await expect(organizer.getByRole("heading", {name: "Marco asked for a new PIN", exact: true})).toBeVisible();
    await shot(organizer, info, "f11-before-helper");
    await organizer.goto("/en/family");
    const row = organizer.getByRole("listitem").filter({has: organizer.getByRole("heading", {name: "Marco", exact: true})});
    await row.locator("summary").filter({hasText: "Edit Marco"}).click();
    await row.getByLabel("Who helps on their own device?").selectOption({label: "Elena"});
    await row.getByRole("button", {name: en.auth.save, exact: true}).click();
    await expect(row.getByRole("status")).toHaveText("Saved.");
    await expect(row.getByText("Looked after by Elena", {exact: true})).toBeVisible();
    for (const [locale, m] of [["en", en], ["es", es]] as const) {
      await organizer.goto(`/${locale}`);
      await expect(organizer.getByRole("heading", {name: m.homeScreen.setupTitle, exact: true})).toBeVisible();
      await expect(organizer.getByRole("link", {name: /new key|llave nueva/})).toHaveCount(0);
      await shot(organizer, info, `f11-after-helper-${locale}`);
    }
    const requests = await f.database.db.select().from(pinResetRequests).where(eq(pinResetRequests.familyId, f.familyId));
    expect(requests).toEqual([expect.objectContaining({personId: f.ids[1], answeredAt: null})]);
    await record(info, "f11-helper-request-state", {pendingRequestRetained: true, person: "Marco", helper: "Elena", actionableHomeCard: false});
  } finally {await f.close();}
});

test("F11 boundary: after lockdown a co-organizer's Home omits operator-only recovery but keeps member requests", async ({browser}, info) => {
  const f = await family(browser);
  try {
    const before = new Date(Date.now() - 10 * 60_000);
    await f.database.db.update(people).set({role: "co_organizer", coOrganizerGrantedAt: before}).where(eq(people.id, f.ids[2]));
    await f.database.db.update(pinCredentials).set({changedAt: before}).where(eq(pinCredentials.familyId, f.familyId));
    const organizer = await f.device(0), co = await f.device(2), intruder = await f.device(), guest = await f.device();
    await signInWithPin(intruder, f.familyId, "Elena", "4268");
    await expect(intruder).toHaveURL(/\/en$/);
    async function requestHelp(name: string) {
      await guest.goto(`/en/sign-in?family=${f.familyId}&all=1`);
      await guest.getByRole("button", {name: "Ask Elena for help", exact: true}).click();
      await guest.getByRole("dialog", {name: "Who needs help?"}).getByRole("button", {name, exact: true}).click();
      await expect(guest.getByRole("status").filter({hasText: "has been asked"})).toBeVisible();
    }
    await requestHelp("Elena");
    await co.goto("/en");
    await expect(co.getByRole("heading", {name: "Elena asked for a new PIN", exact: true})).toBeVisible();
    await shot(co, info, "f11-before-lockdown");
    await organizer.goto("/en/account/notices");
    await organizer.getByRole("link", {name: /signed in as you/}).first().click();
    await organizer.getByRole("button", {name: "That wasn't me", exact: true}).click();
    await organizer.getByRole("dialog").getByRole("button", {name: "Yes, report it", exact: true}).click();
    await expect(organizer.getByRole("heading", {name: "The exchange is paused for now", exact: true})).toBeVisible();
    await signInWithPin(co, f.familyId, "Ana", "4268");
    await expect(co).toHaveURL(/\/en$/);
    for (const [locale, m] of [["en", en], ["es", es]] as const) {
      await co.goto(`/${locale}`);
      await expect(co.getByRole("heading", {name: m.homeScreen.setupTitle, exact: true})).toBeVisible();
      await expect(co.getByRole("link", {name: /new key|llave nueva/})).toHaveCount(0);
      await shot(co, info, `f11-operator-recovery-hidden-${locale}`);
    }
    await requestHelp("Marco");
    await co.goto("/en");
    await expect(co.getByRole("heading", {name: "Marco asked for a new PIN", exact: true})).toBeVisible();
    await co.getByRole("link", {name: "Send Marco a new key", exact: true}).click();
    await expect(co).toHaveURL(new RegExp(`/family/keys#member-${f.ids[1]}$`));
    await expect(co.locator(`#member-${f.ids[1]}`).getByRole("button", {name: en.auth.resetPin, exact: true})).toBeVisible();
    await shot(co, info, "f11-member-recovery-still-actionable");
    const requests = await f.database.db.select().from(pinResetRequests).where(eq(pinResetRequests.familyId, f.familyId));
    expect(requests.filter(r => !r.answeredAt).map(r => r.personId).sort()).toEqual([f.ids[0], f.ids[1]].sort());
    const members = await f.database.db.select().from(people).where(eq(people.familyId, f.familyId));
    expect(members.find(p => p.id === f.ids[0])).toMatchObject({role: "organizer", needsNewKey: true});
    await record(info, "f11-lockdown-request-state", {pendingRequests: ["Elena", "Marco"], organizerNeedsOperatorRecovery: true, homeShowsOnly: "Marco"});
  } finally {await f.close();}
});

for (const locale of ["en", "es"] as const) {
  test(`F12: anonymous list question appears on Home and, once due, the inbox; survives unrelated dropout repair; answered in ${locale}`, async ({browser}, info) => {
    const f = await family(browser);
    try {
      const m = locale === "en" ? en : es;
      const asker = await f.device(0), recipient = await f.device(1);
      await ask(f, asker, 1, locale);
      await recipient.goto(`/${locale}`);
      await expect(recipient.getByRole("heading", {name: m.homeScreen.questionTitle, exact: true})).toBeVisible();
      await expect(recipient.getByRole("main")).not.toContainText("Elena");
      await shot(recipient, info, `f12-home-question-${locale}`);
      // the owner's notice is held back 10–60 minutes so its timing names nobody
      await recipient.goto(`/${locale}/notifications`);
      await expect(recipient.getByRole("heading", {name: es.notify.templates["list-question-asked"].title, exact: true})).toHaveCount(0);
      await f.database.db.update(outbox).set({deliverAfter: sql`now()`}).where(eq(outbox.familyId, f.familyId));
      await recipient.reload();
      const notice = recipient.getByRole("listitem").filter({has: recipient.getByRole("heading", {name: es.notify.templates["list-question-asked"].title, exact: true})});
      await expect(notice).toBeVisible();
      await expect(notice.getByRole("link")).toHaveCount(0);
      await expect(recipient.getByRole("main")).not.toContainText("ribbons");
      await expect(recipient.getByRole("main")).not.toContainText("Elena");
      await shot(recipient, info, `f12-informational-notice-${locale}`);
      await asker.goto(f.manage);
      await asker.locator("summary").filter({hasText: /^Dropouts and late joiners$/}).click();
      await asker.getByRole("button", {name: "Diego can’t take part", exact: true}).click();
      await asker.getByRole("button", {name: "Yes, take Diego out", exact: true}).click();
      await expect.poll(async () => (await f.database.db.select().from(exchanges).where(eq(exchanges.id, f.exchangeId)))[0].drawVersion).toBe(2);
      const pair = (await f.database.db.select().from(assignments).where(and(eq(assignments.familyId, f.familyId), eq(assignments.giverId, f.ids[0]))))[0];
      expect(openText(f.key, {familyId: f.familyId, exchangeId: f.exchangeId, giverId: pair.giverId, version: pair.version, field: "assignment"}, pair.recipientSealed)).toBe(f.ids[1]);
      await recipient.goto(`/${locale}`);
      await expect(recipient.getByRole("heading", {name: m.homeScreen.questionTitle, exact: true})).toBeVisible();
      await shot(recipient, info, `f12-question-after-repair-${locale}`);
      await recipient.getByRole("link", {name: m.homeScreen.questionButton, exact: true}).click();
      await expect(recipient).toHaveURL(new RegExp(`/${locale}/lists/questions$`));
      await answerOnBoard(recipient, locale, "Yes, blue would be lovely.");
      await shot(recipient, info, `f12-answer-saved-${locale}`);
      await recipient.goto(`/${locale}`);
      await expect(recipient.getByRole("heading", {name: m.homeScreen.questionTitle, exact: true})).toHaveCount(0);
      await asker.goto(`/${locale}/notifications`);
      await expect(asker.getByRole("heading", {name: en.notify.templates["list-question-answered"].title, exact: true})).toBeVisible();
      await record(info, `f12-notice-routing-${locale}`, (await f.notices()).map(n => ({recipient: f.names[f.ids.indexOf(n.personId!)], template: n.template, language: n.language, requesterName: n.requesterName})));
    } finally {await f.close();}
  });
}
