import {randomBytes, randomUUID} from "node:crypto";
import {and, eq, sql} from "drizzle-orm";
import {afterAll, beforeAll, expect, it, vi} from "vitest";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, people} from "../../src/server/db/schema";
import {createExchange, ownRevealOpenings, revealMyPerson, runDraw, setParticipants} from "../../src/server/draw";
import {disputeUsedKey, issueKey, redeemKey, signInDevice, signInWithPin, type Device} from "../../src/server/auth/access";
import {hideBorrowedPerson, returnBorrowedPhone} from "../../src/server/auth/borrowed";
import {authEvents} from "../../src/server/auth/schema";
import {account, disputeSession, endSessions, ownSessionIds} from "../../src/server/auth/security";
import {digest, findViewer, parseSession, secret} from "../../src/server/auth/session";
import {requireIssuedKey} from "../helpers/issued-key";

/**
 * QA F1: your own reveal must not show up as "opened on other devices" with a one-tap "That wasn't me",
 * whether you signed out and back in on the same phone or opened your first key on a relative's phone.
 * A genuinely different phone still does.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({cookies: async () => ({get: () => undefined})}));

const databaseUrl = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("The own-openings integration tests need a disposable Postgres database");
const admin = connectDatabase(databaseUrl);
const suffix = randomBytes(6).toString("hex");
const appRole = `own_open_app_${suffix}`;
const drawRole = `own_open_sealed_${suffix}`;
const password = randomBytes(24).toString("hex");
const testFamilies = new Set<string>();

function login(name: string) {
  const url = new URL(databaseUrl!);
  url.username = name;
  url.password = password;
  return url.toString();
}

// Real request roles, so the draw role's column grants are exercised too.
const app = connectDatabase(login(appRole));
const pepper = secret();
const pin = "4268";
const phone = (): Device => ({hash: digest(secret()), kind: "iphone", network: null});

beforeAll(async () => {
  for (const [name, role] of [[appRole, "fge_app"], [drawRole, "fge_draw"]]) {
    await admin.db.execute(sql`CREATE ROLE ${sql.identifier(name)} LOGIN NOINHERIT PASSWORD ${sql.raw(`'${password}'`)}`);
    await admin.db.execute(sql`GRANT ${sql.identifier(role)} TO ${sql.identifier(name)}`);
  }
  vi.stubEnv("DATABASE_URL", login(appRole));
  vi.stubEnv("DRAW_DATABASE_URL", login(drawRole));
  vi.stubEnv("ASSIGNMENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
});

afterAll(async () => {
  for (const familyId of testFamilies) await admin.db.delete(families).where(eq(families.id, familyId));
  await app.close();
  await admin.db.execute(sql`DROP ROLE IF EXISTS ${sql.identifier(appRole)}, ${sql.identifier(drawRole)}`);
  await admin.close();
  vi.unstubAllEnvs();
});

const tx = <T>(familyId: string, action: Parameters<typeof runForFamily<T>>[2]) => runForFamily(app.db, familyId, action);
const resolve = async (cookie: string) => {
  const parsed = parseSession(cookie)!;
  return (await tx(parsed.familyId, (t) => findViewer(t, parsed)))!;
};

/** The Ortega family, fictional: Elena organizes; Lucia's phone is signed in as Lucia; Diego and Rosa have first keys. */
async function fixture() {
  const familyId = randomUUID();
  testFamilies.add(familyId);
  const names = ["Elena", "Lucia", "Diego", "Rosa"] as const;
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<(typeof names)[number], string>;
  await tx(familyId, async (t) => {
    await t.insert(families).values({id: familyId, name: "Ortega"});
    await t.insert(people).values(names.map((name) => ({
      familyId, id: ids[name], displayName: name, role: name === "Elena" ? "organizer" as const : "member" as const,
    })));
  });
  const luciaPhone = phone();
  const organizer = await resolve((await tx(familyId, (t) => signInDevice(t, familyId, ids.Elena, phone(), new Date()))).cookie);
  const lucia = await resolve((await tx(familyId, (t) => signInDevice(t, familyId, ids.Lucia, luciaPhone, new Date()))).cookie);
  const key = async (name: (typeof names)[number], kind: "share" | "reset" = "share") =>
    requireIssuedKey(await tx(familyId, (t) => issueKey(t, organizer, ids[name], kind, pepper, new Date()))).token!;
  const redeem = (token: string, device: Device, lendTo?: typeof lucia) => tx(familyId, (t) => redeemKey(t, {
    familyId, value: token, typed: false, pin, confirmation: pin, pepper, device, currentViewer: lendTo ?? null, now: new Date(),
    lend: Boolean(lendTo),
  }));
  const pinSignIn = async (name: (typeof names)[number], device: Device) => {
    const result = await tx(familyId, (t) => signInWithPin(t, familyId, ids[name], pin, pepper, device, new Date()));
    if (!result.session) throw new Error(`PIN sign-in refused: ${result.error}`);
    return resolve(result.session.cookie);
  };
  const {id: exchangeId} = await createExchange(organizer, {
    name: "Ortega Christmas 2026", giftDay: "2026-12-24", giftTime: "19:00", place: "Lucia's", budgetAmount: "50",
    listDeadline: "2026-12-10", drawDay: "2026-12-01",
  });
  await setParticipants(organizer, exchangeId, Object.values(ids));
  await runDraw(organizer, exchangeId, {expectedVersion: 0});
  return {familyId, ids, organizer, lucia, luciaPhone, key, redeem, pinSignIn, exchangeId};
}

/** What You's "opened on other devices" card lists: openings by sessions that were not this person's own. */
async function openedElsewhere(viewer: Awaited<ReturnType<typeof resolve>>) {
  const mine = await tx(viewer.familyId, (t) => ownSessionIds(t, viewer));
  return (await ownRevealOpenings(viewer)).filter(({sessionId}) => !mine.has(sessionId)).map(({sessionId}) => sessionId);
}

it("keeps your own opening on your own phone across sign-out and sign-in (repro A)", async () => {
  const f = await fixture();
  const diegoPhone = phone();
  const first = await resolve((await f.redeem(await f.key("Diego"), diegoPhone)).session!.cookie);
  await revealMyPerson(first, f.exchangeId, 1);
  await tx(f.familyId, (t) => endSessions(t, first, new Date(), false));

  const again = await f.pinSignIn("Diego", diegoPhone);
  // the opening is still on record for the draw, but it was this phone
  expect((await ownRevealOpenings(again)).map(({sessionId}) => sessionId)).toEqual([first.sessionId]);
  expect(await openedElsewhere(again)).toEqual([]);
  const {activity} = await tx(f.familyId, (t) => account(t, again));
  const earlier = activity.filter(({sessionId}) => sessionId === first.sessionId);
  expect(earlier.map(({kind}) => kind).sort()).toEqual(["keyUsed", "newDevice"]);
  expect(earlier.every(({own}) => own)).toBe(true);
  // "That wasn't me" is refused for it, so nothing is signed out and nobody is drawn again
  await expect(tx(f.familyId, (t) => disputeSession(t, again, first.sessionId, new Date()))).resolves.toBe(false);
  expect(await ownRevealOpenings(again)).toEqual([expect.objectContaining({sessionId: first.sessionId, disputed: false})]);

  // a genuinely different phone still counts as another device, and can be reported
  const other = await f.pinSignIn("Diego", phone());
  await revealMyPerson(other, f.exchangeId, 1);
  expect(await openedElsewhere(again)).toEqual([other.sessionId]);
  const {activity: later} = await tx(f.familyId, (t) => account(t, again));
  expect(later.filter(({sessionId}) => sessionId === other.sessionId).map(({own}) => own)).toEqual([false]);
  await expect(tx(f.familyId, (t) => disputeSession(t, again, other.sessionId, new Date()))).resolves.toBe(true);
});

it.each(["both", "session", "key"] as const)("keeps borrowed openings private until their own key is disputed, linked by %s (repro B)", async (reference) => {
  const f = await fixture();
  const rosaKey = await f.key("Rosa");
  const borrowed = await resolve((await f.redeem(rosaKey, f.luciaPhone, f.lucia)).session!.cookie);
  expect(borrowed.borrowed).toBeDefined();
  await revealMyPerson(borrowed, f.exchangeId, 1);
  await expect(tx(f.familyId, (t) => hideBorrowedPerson(t, borrowed, new Date()))).resolves.toBe(true);
  await tx(f.familyId, (t) => returnBorrowedPhone(t, borrowed, new Date()));

  // later, on her own phone, with the PIN she made on Lucia's
  const own = await f.pinSignIn("Rosa", phone());
  expect((await ownRevealOpenings(own)).map(({sessionId}) => sessionId)).toEqual([borrowed.sessionId]);
  expect(await openedElsewhere(own)).toEqual([]);
  const {activity} = await tx(f.familyId, (t) => account(t, own));
  const onLucias = activity.filter(({sessionId}) => sessionId === borrowed.sessionId);
  expect(onLucias.map(({kind}) => kind).sort()).toEqual(["keyUsed", "newDevice"]);
  expect(onLucias.every(({own: mine}) => mine)).toBe(true);
  await expect(tx(f.familyId, (t) => disputeSession(t, own, borrowed.sessionId, new Date()))).resolves.toBe(false);

  // Lucia's own sign-ins on her phone are still hers alone: Rosa's borrowed sign-in never makes them Rosa's
  expect([...await tx(f.familyId, (t) => ownSessionIds(t, own))]).not.toContain(f.lucia.sessionId);

  // once Rosa says she never opened her key, that borrowed sign-in may have been someone else after all
  await expect(tx(f.familyId, (t) => disputeUsedKey(t, f.familyId, rosaKey, false, pepper, phone(), new Date())))
    .resolves.toEqual({success: "keyDisputed"});
  if (reference !== "both") {
    await admin.db.update(authEvents).set(reference === "key" ? {sessionId: null} : {keyId: null}).where(and(
      eq(authEvents.familyId, f.familyId), eq(authEvents.personId, f.ids.Rosa), eq(authEvents.kind, "keyDisputed"),
    ));
  }
  expect(await openedElsewhere(own)).toEqual([borrowed.sessionId]);
  const {activity: after} = await tx(f.familyId, (t) => account(t, own));
  expect(after.filter(({sessionId}) => sessionId === borrowed.sessionId).every(({own: mine}) => !mine)).toBe(true);
});

it("keeps a legitimate borrowed opening private after an unrelated replacement-key dispute and recovery", async () => {
  const f = await fixture();
  const borrowed = await resolve((await f.redeem(await f.key("Rosa"), f.luciaPhone, f.lucia)).session!.cookie);
  await revealMyPerson(borrowed, f.exchangeId, 1);
  await tx(f.familyId, (t) => hideBorrowedPerson(t, borrowed, new Date()));
  await tx(f.familyId, (t) => returnBorrowedPhone(t, borrowed, new Date()));

  const replacement = await f.key("Rosa", "reset");
  await f.redeem(replacement, phone());
  await expect(tx(f.familyId, (t) => disputeUsedKey(t, f.familyId, replacement, false, pepper, phone(), new Date())))
    .resolves.toEqual({success: "keyDisputed"});
  const own = await resolve((await f.redeem(await f.key("Rosa", "reset"), phone())).session!.cookie);

  expect(await ownRevealOpenings(own)).toEqual([expect.objectContaining({sessionId: borrowed.sessionId, disputed: false})]);
  expect(await openedElsewhere(own)).toEqual([]);
  const {activity} = await tx(f.familyId, (t) => account(t, own));
  const onLucias = activity.filter(({sessionId}) => sessionId === borrowed.sessionId);
  expect(onLucias.map(({kind}) => kind).sort()).toEqual(["keyUsed", "newDevice"]);
  expect(onLucias.every(({own: mine}) => mine)).toBe(true);
  await expect(tx(f.familyId, (t) => disputeSession(t, own, borrowed.sessionId, new Date()))).resolves.toBe(false);
});
