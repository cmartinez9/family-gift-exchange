import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {promisify} from "node:util";
import {expect, test, type Browser, type Page, type TestInfo} from "@playwright/test";
import {and, eq, sql} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, households, keepApart, participants, people} from "../../src/server/db/schema";
import {pinCredentials, sessionDisputes} from "../../src/server/auth/schema";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {disputeSession} from "../../src/server/auth/security";
import {assignments, drawRuleSnapshots, practiceFamilies, questions} from "../../src/server/draw/schema";
import {drawSeal, openText, sealText} from "../../src/server/draw/sealing";
import {modelOneLoop, possibleDraws} from "../helpers/possible-draws";
import {expectHome, openKey, settled, signInWithPin, signOut, skipFaceId} from "../helpers/pin-pad";
import {openPerson as reveal} from "../helpers/open-person";

// Seed only the starting state: a known, encrypted cycle in a disposable database.
// Reveals, questions, reporting, recovery, and redraws run against the HTTPS app.
async function fixture(browser: Browser, count: number, organizer = 0, coOrganizer: number | null = null, deviceCount = count, draft = false) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids: string[] = Array.from({length: count}, () => randomUUID());
  const names = ids.map((_, index) => `Person ${String.fromCharCode(65 + index)}`);
  const previous = new Map(ids.map((id, index) => [id, ids[(index + 1) % ids.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  const joinedAt = new Date(Date.now() - 86_400_000);
  await database.db.insert(families).values({id: familyId, name: "Recovery browser family"});
  await database.db.insert(people).values(ids.map((id, index) => ({familyId, id, displayName: names[index],
    role: index === organizer ? "organizer" as const : index === coOrganizer ? "co_organizer" as const : "member" as const,
  })));
  await database.db.insert(pinCredentials).values(ids.map((personId) => ({familyId, personId, pinHash, joinedAt, changedAt: joinedAt})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Recovery Christmas", giftDay: "2023-01-06",
    status: draft ? "setup" : "drawn", drawVersion: draft ? 0 : 1,
    seal: draft ? null : drawSeal(key, familyId, exchangeId, 1, previous),
  });
  await database.db.insert(participants).values(ids.map((personId) => ({familyId, exchangeId, personId, status: "in" as const})));
  if (!draft) await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: ids.map((id) => ({id, helperId: null, householdId: null})), keepApart: [],
  });
  if (!draft) await database.db.insert(assignments).values(ids.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, previous.get(giverId)!),
  })));
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  async function device(index: number) {
    const token = secret();
    const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[index], digest(token), "iphone", new Date()));
    // reduced motion: each reveal opens at once, so many devices fit in one test
    const context = await browser.newContext({viewport: {width: 393, height: 851}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
      reducedMotion: "reduce"});
    contexts.push(context);
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url: `https://localhost:${process.env.E2E_PORT || "3100"}`, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url: `https://localhost:${process.env.E2E_PORT || "3100"}`, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
    const viewer = {familyId, personId: ids[index], actingAs: ids[index], sessionId: session.id, isOrganizer: index === organizer || index === coOrganizer};
    return {page: await context.newPage(), viewer};
  }
  const devices = [];
  for (let index = 0; index < deviceCount; index++) devices.push(await device(index));
  return {familyId, exchangeId, ids, names, previous, devices, device, database, key,
    member: `/en/exchanges/${exchangeId}`, manage: `/en/exchanges/${exchangeId}/manage`,
    async close() {
      await Promise.allSettled(contexts.map((context) => context.close()));
      const practice = await database.db.select().from(practiceFamilies).where(eq(practiceFamilies.familyId, familyId));
      await database.db.delete(families).where(eq(families.id, familyId));
      for (const row of practice) await database.db.delete(families).where(eq(families.id, row.practiceFamilyId));
      await database.close();
    },
  };
}

async function open(page: Page, path: string) {
  await page.goto(path);
  return reveal(page);
}

/**
 * A private question from before questions moved to lists: the app no longer asks them, but ones already asked stay
 * answerable until the season closes, and a redraw still clears them. Seeded sealed, as the app stored them.
 */
async function ask(f: Awaited<ReturnType<typeof fixture>>, giver: number, text: string) {
  const id = randomUUID();
  const giverId = f.ids[giver];
  const binding = {familyId: f.familyId, exchangeId: f.exchangeId, giverId, questionId: id, version: 1};
  await f.database.db.insert(questions).values({familyId: f.familyId, exchangeId: f.exchangeId, id, askerId: giverId, drawVersion: 1,
    recipientSealed: sealText(f.key, {...binding, field: "question-recipient"}, f.previous.get(giverId)!),
    text: sealText(f.key, {...binding, field: "question-text"}, text).toString("base64")});
  const page = f.devices[giver].page;
  await page.reload();
  await expect(page.locator('[data-question="waiting"]').filter({hasText: text})).toBeVisible();
}

async function answer(page: Page, text: string) {
  await page.getByRole("link", {name: /A question for you/}).click();
  await page.getByLabel("Your answer").fill(text);
  await page.getByRole("button", {name: "Send my answer", exact: true}).click();
}

async function reportOpening(page: Page) {
  await page.goto("/en/account");
  const section = page.locator("section").filter({has: page.getByRole("heading", {name: "Your person opened on other devices"})});
  await section.getByRole("button", {name: "That wasn't me"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Yes, report it", exact: true}).click();
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  // Full-page captures move fixed sheets away from their actual phone viewport.
  const sheet = await page.getByRole("dialog").isVisible();
  await page.screenshot({path: info.outputPath(`${name}.png`), fullPage: !sheet, animations: "disabled", scale: "css"});
}

for (const recovery of ["local repair", "confirmed redraw"] as const) {
  test(`four-person disputed reveal restores every match through ${recovery}`, async ({browser}, info) => {
    const f = await fixture(browser, 4, 0, 2);
    try {
      expect(await open(f.devices[1].page, f.member)).toBe("Person C");
      const owner = await f.device(1);
      if (recovery === "local repair") {
        await reportOpening(owner.page);
        await expect(owner.page).toHaveURL(/reported=1/);
        await f.devices[1].page.goto("/en/account");
        await expect(f.devices[1].page).toHaveURL(/\/en\/sign-in$/);
      } else {
        // Persist the pending report without running the report action's automatic repair.
        // The organizer's actual browser then executes the confirmed full redraw.
        expect(await runForFamily(f.database.db, f.familyId, (tx) => disputeSession(
          tx, owner.viewer, f.devices[1].viewer.sessionId, new Date(),
        ))).toBe(true);
        const page = f.devices[0].page;
        await page.goto(f.manage);
        await page.locator("summary").filter({hasText: /^Replace the entire draw$/}).click();
        await page.getByLabel("Type the confirmation").fill("REDRAW");
        await page.getByRole("button", {name: "Replace the entire draw", exact: true}).click();
        await expect(page.getByText("0 of 4 have opened their person.", {exact: true})).toBeVisible();
      }
      const actual = new Map<string, string>();
      for (let index = 0; index < 4; index++) actual.set(f.names[index], await open(index === 1 ? owner.page : f.devices[index].page, f.member));
      expect(actual.get("Person B")).not.toBe("Person C");
      expect(new Set(actual.values()).size).toBe(4);
      for (const [giver, recipient] of actual) expect(giver).not.toBe(recipient);
      await f.devices[0].page.goto(`${f.manage}?check=1`);
      await expect(f.devices[0].page.getByRole("heading", {name: "The sealed draw passes all the rules."})).toBeVisible();
      await expect(f.devices[0].page.getByText("4 of 4 have opened their person.", {exact: true})).toBeVisible();
      await capture(f.devices[0].page, info, "four-person-access-restored");
      await f.devices[1].page.goto(f.member);
      await expect(f.devices[1].page).toHaveURL(/\/en\/sign-in$/);
      await info.attach("revealed-results", {body: JSON.stringify(Object.fromEntries(actual), null, 2), contentType: "application/json"});
    } finally { await f.close(); }
  });

  test(`six-person organizer recovers a disputed own reveal through ${recovery}`, async ({browser}, info) => {
    // five members sign back in and each lands on Home, which loads their whole season
    test.setTimeout(90_000);
    const f = await fixture(browser, 6);
    try {
      expect(await open(f.devices[0].page, f.member)).toBe("Person B");
      const reporter = await f.device(0);
      await reportOpening(reporter.page);
      await expect(reporter.page.getByRole("heading", {name: "The exchange is paused for now", exact: true})).toBeVisible();
      const {stdout} = await promisify(execFile)("pnpm", ["--silent", "admin:organizer-key", f.familyId], {
        env: {...process.env, DATABASE_ADMIN_URL: process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL,
          AUTH_SECRET: process.env.E2E_AUTH_SECRET, AUTH_ORIGIN: new URL(reporter.page.url()).origin},
      });
      const page = reporter.page;
      await openKey(page, JSON.parse(stdout).url, "6285");
      await skipFaceId(page);
      await expect(page.getByRole("heading", {name: "Person A", exact: true})).toBeVisible();
      if (recovery === "confirmed redraw") {
        await page.goto(f.manage);
        await page.locator("summary").filter({hasText: /^Replace the entire draw$/}).click();
        await page.getByLabel("Type the confirmation").fill("REDRAW");
        await page.getByRole("button", {name: "Replace the entire draw", exact: true}).click();
        await expect(page.getByText("0 of 6 have opened their person.", {exact: true})).toBeVisible();
      }
      expect(await open(page, f.member)).not.toBe("Person B");
      await capture(page, info, "organizer-own-reveal-recovered");
      for (let index = 1; index < 6; index++) {
        const member = f.devices[index].page;
        await signInWithPin(member, f.familyId, f.names[index], "4268");
        await expectHome(member);
        await open(member, f.member);
      }
      await page.goto(`${f.manage}?check=1`);
      await expect(page.getByRole("heading", {name: "The sealed draw passes all the rules."})).toBeVisible();
      await expect(page.getByText("6 of 6 have opened their person.", {exact: true})).toBeVisible();
      await capture(page, info, "all-six-matches-restored");
    } finally { await f.close(); }
  });
}

// QA F1: your own reveal on your own phone is never "another device", and "That wasn't me" asks before it acts.
test("an opening on your own phone before a sign-out stays yours; another phone's can be reported only after a confirm", async ({browser, browserName}, info) => {
  const f = await fixture(browser, 4);
  const cdp = browserName === "chromium" ? await f.devices[1].page.context().newCDPSession(f.devices[1].page) : null;
  try {
    const own = f.devices[1].page;
    await open(own, f.member);
    await signOut(own);
    await signInWithPin(own, f.familyId, f.names[1], "4268");
    await expectHome(own);
    await own.goto("/en/account");
    const section = own.locator("section").filter({has: own.getByRole("heading", {name: en.auth.revealActivity})});
    await expect(section.getByText(en.auth.noRevealActivity)).toBeVisible();
    await expect(section.getByRole("button", {name: en.auth.notMe})).toHaveCount(0);
    await own.screenshot({path: info.outputPath("own-phone-after-sign-in.png"), fullPage: true});

    if (cdp) {
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {protocol: "ctap2", transport: "internal",
        hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}});
      await own.goto("/en/face-id");
      await own.getByRole("button", {name: en.getIn.face.yes, exact: true}).click();
      await expect(own).toHaveURL(/\/en\/account$/);
      await signOut(own);
      await own.goto("/en");
      await own.getByRole("button", {name: en.auth.signInFaceId, exact: true}).click();
      await expectHome(own);
      await own.goto("/en/account");
      await expect(section.getByText(en.auth.noRevealActivity)).toBeVisible();
      await expect(section.getByRole("button", {name: en.auth.notMe})).toHaveCount(0);
      await own.screenshot({path: info.outputPath("own-phone-after-face-id-sign-in.png"), fullPage: true});
    }

    // a genuinely different phone still shows up, and reporting it asks first
    const other = await f.device(1);
    await open(other.page, f.member);
    await own.reload();
    await expect(section.getByText(/^Recovery Christmas: opened on iPhone\.$/)).toHaveCount(1);
    const beforeCancel = await f.database.db.select().from(assignments).where(eq(assignments.familyId, f.familyId)).orderBy(assignments.giverId);
    for (const locale of ["en", "es"] as const) {
      const t = (locale === "en" ? en : es);
      await own.goto(`/${locale}/account`);
      const card = own.locator("section").filter({has: own.getByRole("heading", {name: t.auth.revealActivity})});
      await card.getByRole("button", {name: t.auth.notMe, exact: true}).click();
      const sheet = own.getByRole("dialog", {name: t.getIn.wasThat.confirmTitle});
      await expect(sheet).toBeVisible();
      await expect(sheet.getByText(t.getIn.wasThat.confirmRedraw)).toBeVisible();
      await expect(sheet.getByText(t.getIn.wasThat.confirmDevice.replace("{device}", "iPhone"))).toBeVisible();
      await settled(own);
      await own.screenshot({path: info.outputPath(`${locale}-not-me-confirm.png`)});
      await sheet.getByRole("button", {name: t.getIn.wasThat.cancel, exact: true}).click();
      await expect(sheet).toBeHidden();
    }
    // Cancel changed nothing: no report, the other phone is still signed in, the draw is untouched
    await expect(own).not.toHaveURL(/reported=1/);
    expect(await f.database.db.select().from(sessionDisputes).where(eq(sessionDisputes.familyId, f.familyId))).toEqual([]);
    await other.page.goto("/en/account");
    await expect(other.page.getByRole("heading", {name: f.names[1], exact: true})).toBeVisible();
    const [exchange] = await f.database.db.select({version: exchanges.drawVersion}).from(exchanges).where(eq(exchanges.id, f.exchangeId));
    expect(exchange.version).toBe(1);
    expect(await f.database.db.select().from(assignments).where(eq(assignments.familyId, f.familyId)).orderBy(assignments.giverId)).toEqual(beforeCancel);
  } finally {
    await cdp?.detach();
    await f.close();
  }
});

test("organizer cannot infer a repaired recipient from their match, question retention, opened count, and loop proof", async ({browser}, info) => {
  const f = await fixture(browser, 6, 4);
  try {
    for (const device of f.devices) await open(device.page, f.member);
    await ask(f, 3, "Recognizable question from D");
    const owner = await f.device(1);
    await reportOpening(owner.page);
    await expect(owner.page).toHaveURL(/reported=1/);
    const organizer = f.devices[4].page;
    await organizer.goto(`${f.manage}?check=1`);
    await expect(organizer.getByRole("heading", {name: "The sealed draw passes all the rules."})).toBeVisible();
    const seenText = await organizer.getByText(/^\d of 6 have opened their person\.$/).innerText();
    const seen = Number(seenText.split(" ")[0]);
    const singleLoop = organizer.getByText(en.draw.oneLoop, {exact: true});
    await expect(singleLoop.or(organizer.getByText(en.draw.multipleLoops, {exact: true}))).toBeVisible();
    const oneLoop = await singleLoop.isVisible();
    await capture(organizer, info, "organizer-public-proof");
    await organizer.goto(`${f.member}?answer=1`);
    const question = organizer.getByRole("heading", {name: "Recognizable question from D", exact: true});
    await expect(question.or(organizer.getByText(en.draw.noIncoming, {exact: true}))).toBeVisible();
    const questionRetained = await question.isVisible();
    const actual = new Map<string, string>();
    for (let index = 0; index < 6; index++) {
      const recipient = await open(index === 1 ? owner.page : f.devices[index].page, f.member);
      actual.set(f.ids[index], f.ids[f.names.indexOf(recipient)]);
    }
    const changed = (pairs: ReadonlyMap<string, string>) => f.ids.filter((id) => pairs.get(id) !== f.previous.get(id)).length;
    const alternatives = possibleDraws(f.ids).filter((pairs) => pairs.get(f.ids[1]) !== f.ids[2]
      && changed(pairs) === changed(actual) && pairs.get(f.ids[4]) === actual.get(f.ids[4])
      && f.ids.filter((id) => pairs.get(id) === f.previous.get(id)).length === seen
      && (pairs.get(f.ids[3]) === f.ids[4]) === questionRetained && modelOneLoop(pairs) === oneLoop);
    const possibleRecipients = new Set(alternatives.map((pairs) => pairs.get(f.ids[1])));
    expect(possibleRecipients.size).toBeGreaterThan(1);
    expect(actual.get(f.ids[1])).not.toBe(f.ids[2]);
    await info.attach("privacy-observations", {body: JSON.stringify({changed: changed(actual), opened: seen, oneLoop,
      questionRetained, possibleRecipientNames: [...possibleRecipients].map((id) => f.names[f.ids.indexOf(id!)]),
    }, null, 2), contentType: "application/json"});
    await capture(organizer, info, "organizer-private-view");
  } finally { await f.close(); }
});

test("practice starts and draws without reconciling a pending real-family dispute", async ({browser}, info) => {
  const f = await fixture(browser, 4, 0, 2);
  try {
    await open(f.devices[1].page, f.member);
    const reporter = await f.device(1);
    expect(await runForFamily(f.database.db, f.familyId, (tx) => disputeSession(
      tx, reporter.viewer, f.devices[1].viewer.sessionId, new Date(),
    ))).toBe(true);
    const page = f.devices[0].page;
    await page.goto("/en/exchanges/practice");
    await page.getByRole("button", {name: "Start practice", exact: true}).click();
    await page.getByRole("button", {name: "Draw names", exact: true}).click();
    await expect(page.getByRole("listitem").filter({hasText: / gives to /})).toHaveCount(6);
    await page.reload();
    await expect(page.getByRole("listitem").filter({hasText: / gives to /})).toHaveCount(6);
    const [real] = await f.database.db.select().from(exchanges).where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    expect(real.drawVersion).toBe(1);
    expect(real.disputedRevealRepairedAt).toBeNull();
    await capture(page, info, "practice-independent-of-real-dispute");
    const guest = f.devices[1].page;
    await guest.goto(page.url());
    await expect(guest).toHaveURL(/\/en\/sign-in$/);
  } finally { await f.close(); }
});

test("closed undated history cannot bypass the active draw's family-removal guard", async ({browser}, info) => {
  const f = await fixture(browser, 4);
  try {
    await f.database.db.insert(exchanges).values({familyId: f.familyId, id: randomUUID(), name: "Closed undated history", status: "closed"});
    const page = f.devices[0].page;
    await page.goto("/en/family");
    const person = page.getByRole("listitem").filter({has: page.getByRole("heading", {name: "Person B", exact: true})});
    await person.locator("summary").filter({hasText: /^Edit Person B$/}).click();
    await expect(person.getByLabel("Who helps on their own device?")).toHaveCount(0);
    await person.locator("summary").filter({hasText: /^Remove Person B$/}).click();
    await person.getByRole("button", {name: "Yes, remove Person B", exact: true}).click();
    await expect(person.getByRole("alert")).toHaveText("The draw has started. Use the exchange's draw controls to change who takes part.");
    await capture(page, info, "active-exchange-removal-guard");
    expect(await open(f.devices[1].page, f.member)).toBe("Person C");
    await page.goto(`${f.manage}?check=1`);
    await expect(page.getByRole("heading", {name: "The sealed draw passes all the rules."})).toBeVisible();
  } finally { await f.close(); }
});

test("a draw avoids households, helper pairs, and keep-apart pairs while a helper can reveal only their dependent", async ({browser}, info) => {
  const f = await fixture(browser, 6);
  try {
    const householdId = randomUUID();
    await f.database.db.insert(households).values({familyId: f.familyId, id: householdId, name: "A and C household"});
    for (const index of [0, 2]) await f.database.db.update(people).set({householdId})
      .where(and(eq(people.familyId, f.familyId), eq(people.id, f.ids[index])));
    await f.database.db.update(people).set({helperId: f.ids[0]})
      .where(and(eq(people.familyId, f.familyId), eq(people.id, f.ids[3])));
    const [personA, personB] = [f.ids[1], f.ids[4]].sort();
    await f.database.db.insert(keepApart).values({familyId: f.familyId, exchangeId: f.exchangeId, personA, personB, reason: "partner"});
    const page = f.devices[0].page;
    await page.goto(f.manage);
    await page.locator("summary").filter({hasText: /^Draw again$/}).click();
    await page.getByRole("button", {name: "Yes, draw names", exact: true}).click();
    await expect(page.getByText("0 of 6 have opened their person.", {exact: true})).toBeVisible();
    const actual = new Map<string, string>();
    for (const index of [0, 1, 2, 4, 5]) actual.set(f.names[index], await open(f.devices[index].page, f.member));
    await page.goto("/en/account");
    await page.getByRole("button", {name: "Help Person D", exact: true}).click();
    // Person D's person is still wrapped, so handing over the phone is the helper's next step.
    await expect(page.getByRole("heading", {name: "Person D's person is ready"})).toBeVisible();
    await expect(page.getByRole("region", {name: "Helping mode"})).toContainText("You're helping Person D");
    actual.set("Person D", await open(page, f.member));
    await capture(page, info, "helper-own-dependent-reveal");
    expect(new Set(actual.values()).size).toBe(6);
    for (const [giver, recipient] of actual) {
      expect(giver).not.toBe(recipient);
      expect(actual.get(recipient)).not.toBe(giver);
      expect([giver, recipient].sort()).not.toEqual(["Person A", "Person C"]);
      expect([giver, recipient].sort()).not.toEqual(["Person A", "Person D"]);
      expect([giver, recipient].sort()).not.toEqual(["Person B", "Person E"]);
    }
    expect(modelOneLoop(actual)).toBe(true);
    await f.devices[3].page.goto(f.member);
    await expect(f.devices[3].page).toHaveURL(/\/en\/sign-in$/);
    await f.devices[1].page.goto(f.manage);
    await expect(f.devices[1].page.getByText("This page could not be found.", {exact: false})).toBeVisible();
    const stored = await f.database.db.select().from(assignments).where(eq(assignments.familyId, f.familyId));
    expect(stored).toHaveLength(6);
    expect(stored.every(({recipientSealed}) => recipientSealed.length > 36 && !f.ids.some((id) => recipientSealed.equals(Buffer.from(id))))).toBe(true);
    const runtime = connectDatabase(process.env.DATABASE_URL!);
    try {
      await expect(runtime.db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE fge_app`);
        await tx.execute(sql`SELECT recipient_sealed FROM assignments`);
      })).rejects.toMatchObject({cause: {code: "42501"}});
    } finally { await runtime.close(); }
    await info.attach("sealed-storage-boundary", {body: JSON.stringify({encryptedAssignments: stored.length,
      storedByteLengths: stored.map(({recipientSealed}) => recipientSealed.length), appReadDenied: true}, null, 2), contentType: "application/json"});
    await info.attach("restricted-draw-results", {body: JSON.stringify(Object.fromEntries(actual), null, 2), contentType: "application/json"});
  } finally { await f.close(); }
});

test("a reveal waiting on the family lock rejects a session revoked before the lock is released", async ({browser}, info) => {
  const f = await fixture(browser, 4);
  const blocker = await f.database.db.$client.connect();
  try {
    const page = f.devices[1].page;
    await page.goto(f.member);
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM families WHERE id = $1 FOR UPDATE", [f.familyId]);
    const pending = page.waitForRequest((request) => request.method() === "POST" && request.url().includes(f.exchangeId));
    const clicking = page.getByRole("button", {name: "Or tap here to open it", exact: true}).click();
    await pending;
    // A second connection verifies that the real action has reached the shared lock.
    const drawLogin = decodeURIComponent(new URL(process.env.E2E_DRAW_DATABASE_URL ?? process.env.DATABASE_URL!).username);
    await expect.poll(async () => {
      const result = await f.database.db.execute(sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND usename = ${drawLogin}`);
      return Number(result.rows[0].count);
    }).toBeGreaterThan(0);
    await blocker.query("UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND id = $2", [f.familyId, f.devices[1].viewer.sessionId]);
    await blocker.query("COMMIT");
    await clicking;
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("You don’t have access to this exchange.");
    await expect(page.getByText(/^You’re giving to /)).toHaveCount(0);
    await capture(page, info, "queued-reveal-rejected-after-revocation");
    const openings = await f.database.db.execute(sql`SELECT count(*)::int AS count FROM draw_openings WHERE family_id = ${f.familyId}`);
    expect(Number(openings.rows[0].count)).toBe(0);
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    await f.close();
  }
});

test("repairs a backlog of disputed reveals within the deadline while practice still works", async ({browser}, info) => {
  test.setTimeout(90_000);
  const f = await fixture(browser, 20, 0, null, 1);
  try {
    // This backlog used to exhaust the search. It must now recover within the
    // application's deadline; localized timeout handling is tested with an
    // explicit solver failure in the draw integration suite.
    const opened: (typeof f.devices)[number]["viewer"][] = [];
    for (let index = 1; index < 20; index++) {
      const device = await f.device(index);
      await open(device.page, f.member);
      opened.push(device.viewer);
      await device.page.close();
    }
    const owner = await f.device(1);
    for (let index = 1; index < 20; index++) {
      const reporter = index === 1 ? owner.viewer : await runForFamily(f.database.db, f.familyId, async (tx) => {
        const session = await createSession(tx, f.familyId, f.ids[index], digest(secret()), "ipad", new Date());
        return {...opened[index - 1], sessionId: session.id};
      });
      expect(await runForFamily(f.database.db, f.familyId, (tx) => disputeSession(
        tx, reporter, opened[index - 1].sessionId, new Date(),
      ))).toBe(true);
    }
    for (const locale of ["en", "es"] as const) {
      const messages = locale === "en" ? en : es;
      await owner.page.goto(f.member.replace("/en/", `/${locale}/`));
      await expect(owner.page.getByRole("main").getByRole("alert")).toHaveCount(0);
      expect(await reveal(owner.page)).not.toBe("Person C");
      await capture(owner.page, info, `${locale}-member-backlog-repaired`);
      const organizer = f.devices[0].page;
      await organizer.goto(`${f.manage.replace("/en/", `/${locale}/`)}?check=1`);
      await expect(organizer.getByRole("heading", {name: messages.draw.verified, exact: true})).toBeVisible();
      await capture(organizer, info, `${locale}-organizer-backlog-repaired`);
    }
    const rows = await f.database.db.select().from(assignments).where(eq(assignments.familyId, f.familyId));
    const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
    const repaired = new Map(rows.map(({giverId, version, recipientSealed}) => {
      expect(version).toBe(2);
      return [giverId, openText(key, {familyId: f.familyId, exchangeId: f.exchangeId, giverId, version, field: "assignment"}, recipientSealed)];
    }));
    for (const giverId of f.ids.slice(1)) expect(repaired.get(giverId)).not.toBe(f.previous.get(giverId));
    const organizer = f.devices[0].page;
    await organizer.goto("/en/exchanges/practice");
    await organizer.getByRole("button", {name: "Start practice", exact: true}).click();
    await organizer.getByRole("button", {name: "Draw names", exact: true}).click();
    await expect(organizer.getByRole("listitem").filter({hasText: / gives to /})).toHaveCount(6);
    await capture(organizer, info, "practice-after-real-backlog-repair");
    const [real] = await f.database.db.select().from(exchanges).where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    expect(real.drawVersion).toBe(2);
    expect(real.disputedRevealRepairedAt).toBeInstanceOf(Date);
  } finally { await f.close(); }
});

test("uses a valid multi-loop fallback when keep-apart rules make one loop impossible", async ({browser}, info) => {
  const f = await fixture(browser, 6);
  try {
    await f.database.db.delete(assignments).where(eq(assignments.familyId, f.familyId));
    await f.database.db.delete(drawRuleSnapshots).where(eq(drawRuleSnapshots.familyId, f.familyId));
    await f.database.db.update(exchanges).set({status: "setup", drawVersion: 0, seal: null})
      .where(and(eq(exchanges.familyId, f.familyId), eq(exchanges.id, f.exchangeId)));
    for (const first of f.ids.slice(0, 3)) for (const second of f.ids.slice(3)) {
      const [personA, personB] = [first, second].sort();
      await f.database.db.insert(keepApart).values({familyId: f.familyId, exchangeId: f.exchangeId, personA, personB, reason: "custom"});
    }
    const page = f.devices[0].page;
    await page.goto(`${f.manage}/draw`);
    await page.getByRole("button", {name: "Draw names", exact: true}).click();
    await expect(page.getByRole("heading", {name: "Names are drawn"})).toBeVisible();
    await page.getByRole("link", {name: "Check the sealed draw", exact: true}).click();
    await expect(page.getByRole("heading", {name: "The sealed draw passes all the rules."})).toBeVisible();
    await expect(page.getByText("The draw uses more than one loop.", {exact: true})).toBeVisible();
    await capture(page, info, "valid-multi-loop-fallback");
    const actual = new Map<string, string>();
    for (let index = 0; index < 6; index++) {
      const recipient = await open(f.devices[index].page, f.member);
      expect(f.names.indexOf(recipient) < 3).toBe(index < 3);
      actual.set(f.names[index], recipient);
    }
    expect(new Set(actual.values()).size).toBe(6);
    expect(modelOneLoop(actual)).toBe(false);
    await info.attach("fallback-draw-results", {body: JSON.stringify(Object.fromEntries(actual), null, 2), contentType: "application/json"});
  } finally { await f.close(); }
});

test("same-named recipients open their exact wishlists in English and Spanish", async ({browser}, info) => {
  const f = await fixture(browser, 6);
  try {
    for (const index of [1, 2]) {
      await f.database.db.update(people).set({displayName: "Alex"})
        .where(and(eq(people.familyId, f.familyId), eq(people.id, f.ids[index])));
      const page = f.devices[index].page;
      await page.goto(`/en/lists/${f.ids[index]}/items/new?kind=note`);
      await page.getByLabel(en.lists.title, {exact: true}).fill(index === 1 ? "Alex's telescope" : "Alex's knitting book");
      await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
      await expect(page.getByRole("article")).toHaveCount(1);
    }
    for (const [locale, index, title] of [["en", 0, "Alex's telescope"], ["es", 1, "Alex's knitting book"]] as const) {
      const page = f.devices[index].page;
      await page.goto(f.member.replace("/en/", `/${locale}/`));
      const link = page.getByRole("link", {name: locale === "en" ? "Open Alex's wishlist" : "Ver la lista de Alex", exact: true});
      await expect(link).toHaveCount(0);
      await reveal(page);
      await expect(link).toHaveAttribute("href", `/${locale}/lists/${f.ids[index + 1]}`);
      await capture(page, info, `${locale}-exact-recipient-reveal`);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/lists/${f.ids[index + 1]}$`));
      await expect(page.getByRole("article", {name: title, exact: true})).toBeVisible();
      await expect(page.getByRole("article")).toHaveCount(1);
      await capture(page, info, `${locale}-exact-recipient-wishlist`);
    }
  } finally { await f.close(); }
});

test("a wishlist save queued behind a session revocation cannot insert an item", async ({browser}, info) => {
  const f = await fixture(browser, 4);
  const blocker = await f.database.db.$client.connect();
  try {
    const page = f.devices[1].page;
    await page.goto(`/en/lists/${f.ids[1]}/items/new?kind=note`);
    await page.getByLabel(en.lists.title, {exact: true}).fill("Revoked session's gift");
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM families WHERE id = $1 FOR UPDATE", [f.familyId]);
    const clicking = page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    const appLogin = decodeURIComponent(new URL(process.env.DATABASE_URL!).username);
    await expect.poll(async () => {
      const result = await f.database.db.execute(sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND usename = ${appLogin}`);
      return Number(result.rows[0].count);
    }).toBeGreaterThan(0);
    await blocker.query("UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND id = $2", [f.familyId, f.devices[1].viewer.sessionId]);
    await blocker.query("COMMIT");
    await clicking;
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("You can’t make this change.");
    const result = await f.database.db.execute(sql`SELECT count(*)::int AS count FROM items WHERE family_id = ${f.familyId}`);
    expect(Number(result.rows[0].count)).toBe(0);
    await capture(page, info, "queued-wishlist-save-rejected-after-revocation");
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    await f.close();
  }
});

test("reporting a session during a real link fetch prevents its pending wishlist save", async ({browser}, info) => {
  test.skip(!process.env.E2E_SLOW_PRODUCT_URL, "Set E2E_SLOW_PRODUCT_URL to a public URL that takes several seconds to respond");
  const f = await fixture(browser, 4);
  const blocker = await f.database.db.$client.connect();
  try {
    const page = f.devices[1].page;
    await open(page, f.member);
    const reporter = await f.device(1);
    await reporter.page.goto("/en/account");
    await page.goto(`/en/lists/${f.ids[1]}/items/new?kind=link`);
    await page.getByLabel(en.lists.title, {exact: true}).fill("Interrupted link save");
    await page.getByLabel("Product link", {exact: true}).fill(process.env.E2E_SLOW_PRODUCT_URL!);
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM families WHERE id = $1 FOR UPDATE", [f.familyId]);
    let completed = false;
    const response = page.waitForResponse((value) => value.request().method() === "POST").then(() => { completed = true; });
    // Submit without blurring the link field, so the actual save fetches the
    // public page rather than using an earlier preview ticket.
    await page.locator('form').filter({has: page.getByLabel("Product link", {exact: true})})
      .evaluate((form: HTMLFormElement) => form.requestSubmit());
    const appLogin = decodeURIComponent(new URL(process.env.DATABASE_URL!).username);
    let backend = 0;
    await expect.poll(async () => {
      const result = await f.database.db.execute(sql`SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND usename = ${appLogin}`);
      backend = Number(result.rows[0]?.pid ?? 0);
      return backend;
    }).toBeGreaterThan(0);
    await blocker.query("COMMIT");
    // The initial list authorization has committed; the save is now doing real
    // network work outside its transaction, with no stubbed application services.
    await expect.poll(async () => {
      const result = await f.database.db.execute(sql`SELECT state, query FROM pg_stat_activity WHERE pid = ${backend}`);
      return result.rows[0];
    }, {intervals: [10]}).toMatchObject({state: "idle", query: "commit"});
    expect(completed).toBe(false);
    const section = reporter.page.locator("section").filter({has: reporter.page.getByRole("heading", {name: "Your person opened on other devices"})});
    await section.getByRole("button", {name: "That wasn't me"}).click();
    await reporter.page.getByRole("dialog").getByRole("button", {name: "Yes, report it", exact: true}).click();
    await expect(reporter.page).toHaveURL(/reported=1/);
    await response;
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("You can’t make this change.");
    const result = await f.database.db.execute(sql`SELECT count(*)::int AS count FROM items WHERE family_id = ${f.familyId}`);
    expect(Number(result.rows[0].count)).toBe(0);
    await capture(page, info, "in-flight-link-save-rejected-after-report");
    await info.attach("interrupted-save", {body: JSON.stringify({initialAuthorizationCommitted: true,
      reportedThroughAccount: true, saveRejected: true, persistedItems: 0}, null, 2), contentType: "application/json"});
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    await f.close();
  }
});

test("dropouts and late joiners preserve unaffected matches while a confirmed redraw clears openings and questions", async ({browser}, info) => {
  // each dropout and late joiner now confirms in a sheet, and openings may replay the reveal
  test.setTimeout(90_000);
  const f = await fixture(browser, 6);
  try {
    for (const device of f.devices) await open(device.page, f.member);
    const asker = f.devices[0].page;
    await ask(f, 0, "Keep this question for B");
    const recipient = f.devices[1].page;
    await recipient.reload();
    await answer(recipient, "Keep this private answer");
    await expect(recipient.getByText("You’ve answered.", {exact: true})).toBeVisible();
    const changed = f.devices[4].page;
    await ask(f, 4, "Erase this question for F");
    await asker.goto(f.manage);
    await asker.locator("summary").filter({hasText: /^Dropouts and late joiners$/}).click();
    await asker.getByRole("button", {name: "Person F can’t take part", exact: true}).click();
    await asker.getByRole("button", {name: "Yes, take Person F out", exact: true}).click();
    await expect(asker.getByText("4 of 5 have opened their person.", {exact: true})).toBeVisible();
    await capture(asker, info, "dropout-preserves-four-openings");
    await asker.goto(f.member);
    await expect(asker.getByText("Keep this private answer", {exact: true})).toBeVisible();
    await changed.reload();
    await expect(changed.getByText("Erase this question for F", {exact: true})).toHaveCount(0);
    await expect(changed.getByLabel("Your anonymous question")).toHaveCount(0);
    await capture(asker, info, "dropout-preserves-unaffected-answer");

    await asker.goto("/en/family");
    await asker.locator("summary").filter({hasText: /^Add a person$/}).click();
    await asker.getByRole("textbox", {name: "Name or nickname", exact: true}).fill("Person G");
    await asker.getByRole("button", {name: "Add a person", exact: true}).click();
    await expect(asker.getByRole("heading", {name: "Person G", exact: true})).toBeVisible();
    const [newPerson] = await f.database.db.select().from(people).where(and(eq(people.familyId, f.familyId), eq(people.displayName, "Person G")));
    f.ids.push(newPerson.id);
    f.names.push("Person G");
    const newcomer = await f.device(6);
    await asker.goto(f.manage);
    await asker.locator("summary").filter({hasText: /^Dropouts and late joiners$/}).click();
    await asker.getByRole("button", {name: "Add Person G to the draw", exact: true}).click();
    await asker.getByRole("button", {name: "Yes, add Person G", exact: true}).click();
    // three of the five change, so none of them can work out who Person G has; Person A, who adds them, keeps theirs
    await expect(asker.getByText(/^[12] of 6 have opened their person\.$/)).toBeVisible();
    await capture(asker, info, "late-join-preserves-unaffected-openings");
    const actual = new Map<string, string>();
    for (const index of [0, 1, 2, 3, 4, 6]) {
      actual.set(f.names[index], await open(index === 6 ? newcomer.page : f.devices[index].page, f.member));
    }
    expect(new Set(actual.values()).size).toBe(6);
    expect([...actual.values()]).not.toContain("Person F");
    const beforeJoin = new Map([["Person A", "Person B"], ["Person B", "Person C"], ["Person C", "Person D"], ["Person D", "Person E"], ["Person E", "Person A"]]);
    expect([...beforeJoin].filter(([giver, target]) => actual.get(giver) !== target)).toHaveLength(3);
    expect(actual.get("Person A")).toBe("Person B");
    await asker.goto(f.manage);
    await asker.locator("summary").filter({hasText: /^Replace the entire draw$/}).click();
    await asker.getByLabel("Type the confirmation").fill("REDRAW");
    await asker.getByRole("button", {name: "Replace the entire draw", exact: true}).click();
    await expect(asker.getByText("0 of 6 have opened their person.", {exact: true})).toBeVisible();
    await capture(asker, info, "full-redraw-clears-every-opening");
    await asker.goto(f.member);
    await expect(asker.getByText("Keep this private answer", {exact: true})).toHaveCount(0);
    await expect(asker.getByText("Keep this question for B", {exact: true})).toHaveCount(0);
    await recipient.reload();
    await expect(recipient.getByText("Keep this question for B", {exact: true})).toHaveCount(0);
    // "Something wrong? → Get a new person" is off for now (NEW_PERSON_REQUESTS in src/server/draw/features.ts),
    // so an opened person offers no way to ask for another one
    await open(asker, f.member);
    await expect(asker.getByRole("button", {name: "Something wrong?", exact: true})).toHaveCount(0);
    await capture(asker, info, "member-cannot-ask-for-a-new-person");
  } finally { await f.close(); }
});

for (const locale of ["en", "es"] as const) {
test(`${locale}: says so before a late join whose only change would let someone work out a match`, async ({browser}, info) => {
  const messages = locale === "en" ? en : es;
  const named = (text: string) => text.replaceAll("{name}", "Person E");
  const f = await fixture(browser, 4);
  try {
    // A and C share a house, B and D share another: the only way to add E changes one giver, who could tell who E has
    const homes = await f.database.db.insert(households).values(["Fir House", "Birch House"].map((name) => ({familyId: f.familyId, name})))
      .returning({id: households.id});
    const home = f.ids.map((_, index) => homes[index % 2].id);
    for (const [index, id] of f.ids.entries()) {
      await f.database.db.update(people).set({householdId: home[index]}).where(and(eq(people.familyId, f.familyId), eq(people.id, id)));
    }
    await f.database.db.update(drawRuleSnapshots).set({roster: f.ids.map((id, index) => ({id, helperId: null, householdId: home[index]}))})
      .where(eq(drawRuleSnapshots.familyId, f.familyId));
    await f.database.db.insert(people).values({familyId: f.familyId, displayName: "Person E"});
    const page = f.devices[0].page;
    const before = await open(page, f.member);
    await page.goto(f.manage.replace("/en/", `/${locale}/`));
    await page.locator("summary").filter({hasText: messages.draw.participation}).click();
    await page.getByRole("button", {name: named(messages.draw.join), exact: true}).click();
    await page.getByRole("button", {name: named(messages.draw.season.joinConfirm), exact: true}).click();
    await expect(page.getByText(named(messages.draw.season.joinRevealing), {exact: true})).toBeVisible();
    // nothing changed yet: still four in the draw
    const [unchanged] = await f.database.db.select({version: exchanges.drawVersion}).from(exchanges).where(eq(exchanges.id, f.exchangeId));
    expect(unchanged.version).toBe(1);
    await capture(page, info, `${locale}-late-join-revealing-warning`);
    await page.getByRole("button", {name: messages.draw.season.notYet, exact: true}).click();
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await page.getByRole("button", {name: named(messages.draw.join), exact: true}).click();
    await expect(page.getByText(named(messages.draw.season.joinRevealing), {exact: true})).toHaveCount(0);
    await page.getByRole("button", {name: named(messages.draw.season.joinConfirm), exact: true}).click();
    await expect(page.getByText(named(messages.draw.season.joinRevealing), {exact: true})).toBeVisible();
    await page.getByRole("button", {name: named(messages.draw.season.joinAnyway), exact: true}).click();
    await expect(page.getByText(locale === "en" ? "1 person already in the exchange has a different match." : "1 persona que ya participaba recibió un nombre diferente.", {exact: true})).toBeVisible();
    // the organizer who adds them keeps their own person when someone else can take the change
    expect(await open(page, f.member)).toBe(before);
  } finally { await f.close(); }
});
}

test("Elena adds Pablo to the QA family without losing Marco or violating the house and helper rules", async ({browser}, info) => {
  const f = await fixture(browser, 7);
  try {
    const names = ["Elena", "Marco", "Sofia", "Lucia", "Diego", "Tomás", "Rosa"];
    f.names.splice(0, f.names.length, ...names);
    const [house] = await f.database.db.insert(households).values({familyId: f.familyId, name: "Ortega house"}).returning();
    const roster = f.ids.map((id, index) => ({id, householdId: [1, 3, 5].includes(index) ? house.id : null, helperId: index === 5 ? f.ids[3] : null}));
    for (const [index, person] of roster.entries()) await f.database.db.update(people).set({displayName: names[index], householdId: person.householdId, helperId: person.helperId}).where(eq(people.id, person.id));
    await f.database.db.update(drawRuleSnapshots).set({roster}).where(eq(drawRuleSnapshots.familyId, f.familyId));
    const [pablo] = await f.database.db.insert(people).values({familyId: f.familyId, displayName: "Pablo"}).returning();
    f.ids.push(pablo.id);
    f.names.push("Pablo");
    const newcomer = await f.device(7);
    const page = f.devices[0].page;
    expect(await open(page, f.member)).toBe("Marco");
    await page.goto(f.manage);
    await page.locator("summary").filter({hasText: /^Dropouts and late joiners$/}).click();
    await page.getByRole("button", {name: "Add Pablo to the draw", exact: true}).click();
    await expect(page.getByText("Pablo gets a person, and a few people already in the exchange get someone new.", {exact: true})).toBeVisible();
    await expect(page.getByText(en.draw.season.joinOthers.replaceAll("{name}", "Pablo"), {exact: true})).toBeVisible();
    await capture(page, info, "elena-adds-pablo-private-confirmation");
    await page.getByRole("button", {name: "Yes, add Pablo", exact: true}).click();
    await expect(page.getByText("3 people already in the exchange have a different match.", {exact: true})).toBeVisible();
    const actual = new Map<string, string>();
    for (const [index, name] of names.entries()) if (index !== 5) actual.set(name, await open(f.devices[index].page, f.member));
    const helper = f.devices[3].page;
    await helper.goto("/en/account");
    await helper.getByRole("button", {name: "Help Tomás", exact: true}).click();
    await expect(helper.getByRole("heading", {name: "Tomás's person is ready", exact: true})).toBeVisible();
    actual.set("Tomás", await open(helper, f.member));
    actual.set("Pablo", await open(newcomer.page, f.member));
    expect(actual.get("Elena")).toBe("Marco");
    expect(new Set(actual.values()).size).toBe(8);
    for (const [giver, recipient] of actual) {
      expect(giver).not.toBe(recipient);
      if (["Marco", "Lucia", "Tomás"].includes(giver)) expect(["Marco", "Lucia", "Tomás"]).not.toContain(recipient);
    }
    await capture(page, info, "elena-still-gives-to-marco");
    await capture(newcomer.page, info, "pablo-opens-his-own-person");
    await info.attach("qa-family-revealed-matches", {body: JSON.stringify(Object.fromEntries(actual), null, 2), contentType: "application/json"});
  } finally { await f.close(); }
});

for (const boundary of ["oversized household", "non-private multiple-giver rematch"] as const) {
  test(`late-join boundary: ${boundary} refuses without offering Add anyway or changing the draw`, async ({browser}, info) => {
    const f = await fixture(browser, 4, 0, null, 1);
    try {
      const [joiner] = await f.database.db.insert(people).values({familyId: f.familyId, displayName: "Person E"}).returning();
      if (boundary === "oversized household") {
        const homes = await f.database.db.insert(households).values(["Fir House", "Birch House"].map((name) => ({familyId: f.familyId, name}))).returning();
        const roster = f.ids.map((id, index) => ({id, helperId: null, householdId: homes[index % 2].id}));
        for (const person of [...roster, {id: joiner.id, householdId: homes[0].id}]) {
          await f.database.db.update(people).set({householdId: person.householdId}).where(eq(people.id, person.id));
        }
        await f.database.db.update(drawRuleSnapshots).set({roster}).where(eq(drawRuleSnapshots.familyId, f.familyId));
      } else {
        await f.database.db.insert(participants).values({familyId: f.familyId, exchangeId: f.exchangeId, personId: joiner.id, status: "out"});
        const pairs = [1, 3].map((index) => {
          const [personA, personB] = [joiner.id, f.ids[index]].sort();
          return {personA, personB};
        });
        await f.database.db.insert(keepApart).values(pairs.map((pair) => ({familyId: f.familyId, exchangeId: f.exchangeId, reason: "custom" as const, ...pair})));
        await f.database.db.update(drawRuleSnapshots).set({keepApart: pairs}).where(eq(drawRuleSnapshots.familyId, f.familyId));
      }
      async function persisted() {
        const [exchange] = await f.database.db.select({version: exchanges.drawVersion, seal: exchanges.seal}).from(exchanges).where(eq(exchanges.id, f.exchangeId));
        const active = await f.database.db.select({id: participants.personId, status: participants.status}).from(participants).where(eq(participants.exchangeId, f.exchangeId));
        const rows = await f.database.db.select().from(assignments).where(eq(assignments.exchangeId, f.exchangeId));
        return {exchange, active, pairs: rows.map((row) => ({giver: row.giverId, recipient: openText(Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64"), {
          familyId: f.familyId, exchangeId: f.exchangeId, giverId: row.giverId, version: row.version, field: "assignment",
        }, row.recipientSealed)})).sort((a, b) => a.giver.localeCompare(b.giver))};
      }
      const before = await persisted();
      const page = f.devices[0].page;
      await page.goto(f.manage);
      await page.locator("summary").filter({hasText: /^Dropouts and late joiners$/}).click();
      await page.getByRole("button", {name: "Add Person E to the draw", exact: true}).click();
      for (let attempt = 0; attempt < 2; attempt++) {
        await page.getByRole("button", {name: "Yes, add Person E", exact: true}).click();
        await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(en.draw.errors.repairImpossible);
        await expect(page.getByRole("button", {name: "Add Person E anyway", exact: true})).toHaveCount(0);
        expect(await persisted()).toEqual(before);
      }
      await capture(page, info, `late-join-${boundary.replaceAll(" ", "-")}-refused`);
      await info.attach("unchanged-sealed-draw", {body: JSON.stringify({before, after: await persisted()}, null, 2), contentType: "application/json"});
    } finally { await f.close(); }
  });
}

for (const locale of ["en", "es"] as const) {
  test(`${locale}: draw check counts only housemates, uses one helper, and opens the seal at 320px and 375px`, async ({browser}, info) => {
    const messages = locale === "en" ? en : es;
    for (const width of [320, 375]) {
      const f = await fixture(browser, 7, 0, null, 1, true);
      try {
        const page = f.devices[0].page;
        await page.emulateMedia({reducedMotion: locale === "en" ? "no-preference" : "reduce"});
        await page.setViewportSize({width, height: 568});
        const path = f.manage.replace("/en/", `/${locale}/`) + "/draw";
        await page.goto(path);
        await expect(page.getByText(locale === "en" ? "7 people, none sharing a house" : "7 personas, ninguna comparte casa", {exact: true})).toBeVisible();
        const homes = await f.database.db.insert(households).values(["Shared house", "Single-person house"].map((name) => ({familyId: f.familyId, name}))).returning();
        await f.database.db.update(people).set({householdId: homes[1].id}).where(eq(people.id, f.ids[0]));
        await page.reload();
        await expect(page.getByText(locale === "en" ? "7 people, none sharing a house" : "7 personas, ninguna comparte casa", {exact: true})).toBeVisible();
        for (const index of [1, 2, 3]) await f.database.db.update(people).set({householdId: homes[0].id}).where(eq(people.id, f.ids[index]));
        await f.database.db.update(people).set({helperId: f.ids[2], displayName: "Tomás"}).where(eq(people.id, f.ids[3]));
        await page.reload();
        await expect(page.getByText(locale === "en" ? "7 people, 3 sharing a house" : "7 personas, 3 comparten una casa", {exact: true})).toBeVisible();
        await expect(page.getByText(locale === "en" ? "Tomás kept from their helper" : "Tomás no saca a quien le ayuda, ni al revés", {exact: true})).toBeVisible();
        await capture(page, info, `${locale}-${width}px-seven-people-three-housemates-one-helper`);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        await page.getByRole("button", {name: messages.draw.drawNames, exact: true}).click();
        const heading = page.getByRole("heading", {name: messages.draw.setup.sealedTitle, exact: true});
        await expect(heading).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        // The heading is observable before the native transition ends. Let WebKit commit its new scroll
        // position before reloading; disabling screenshot animations does not finish a view transition.
        await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
        await expect(heading).toBeInViewport();
        await page.screenshot({path: info.outputPath(`${locale}-${width}px-sealed-viewport.png`), animations: "disabled", scale: "css"});
        await page.reload();
        await expect(heading).toBeInViewport();
      } finally { await f.close(); }
    }
  });
}
