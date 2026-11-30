import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {promisify} from "node:util";
import {and, eq} from "drizzle-orm";
import {afterEach, expect, it, vi} from "vitest";
import {requireIssuedKey} from "../helpers/issued-key";
import {withFamily} from "../../src/server/db/client";
import {families, people} from "../../src/server/db/schema";
import {createFamily, changeCoOrganizer, saveMember, waitingPinResets} from "../../src/server/auth/families";
import {issueKey, issueOrganizerKey, markKeySent, redeemKey, requestPinReset, signInWithPin, type Device, type KeyKind} from "../../src/server/auth/access";
import {account, disputeEvent, endSessions} from "../../src/server/auth/security";
import {authEvents, passkeys, personalKeys, pinCredentials, sessionDisputes, sessions} from "../../src/server/auth/schema";
import {digest, findViewer, parseSession, secret} from "../../src/server/auth/session";
import {createCodePreview} from "../../src/server/auth/code-preview";
import type {Viewer} from "../../src/server/auth";

vi.mock("server-only", () => ({}));

const pepper = secret();
const pin = "4268";
const replacementPin = "6285";
const cleanup = new Set<string>();
const device = (): Device => ({hash: digest(secret()), kind: "iphone", network: null});
const tx = withFamily;

async function resolve(cookie: string) {
  const parsed = parseSession(cookie)!;
  return tx(parsed.familyId, (t) => findViewer(t, parsed));
}

async function fixture() {
  const familyId = randomUUID();
  const start = Date.now() - 3_600_000;
  const at = (minute: number) => new Date(start + minute * 60_000);
  const ownerDevice = device();
  const owner = await tx(familyId, (t) => createFamily(t, {
    familyId, familyName: "Lockdown fixture", displayName: "Organizer", language: "en", pin, pepper,
    device: ownerDevice, now: at(0),
  }));
  cleanup.add(familyId);
  const viewer = (await resolve(owner.cookie))!;
  const issue = (issuer: Viewer, personId: string, kind: KeyKind = "share", when = at(0)) =>
    tx(familyId, (t) => issueKey(t, issuer, personId, kind, pepper, when));
  const redeem = (value: string, phone: Device, when = at(0), chosenPin = pin) => tx(familyId, (t) => redeemKey(t, {
    familyId, value, typed: false, pin: chosenPin, confirmation: chosenPin, pepper,
    device: phone, currentViewer: null, now: when,
  }));
  const login = (personId: string, phone: Device, when = at(0), chosenPin = pin) =>
    tx(familyId, (t) => signInWithPin(t, familyId, personId, chosenPin, pepper, phone, when));
  const add = async (name: string, joined = true, when = at(0)) => {
    await tx(familyId, (t) => saveMember(t, viewer, null, {name, language: "en", helperId: null, householdId: null}));
    const [person] = await tx(familyId, (t) => t.select().from(people).where(eq(people.displayName, name)));
    const phone = device();
    const key = joined ? requireIssuedKey(await issue(viewer, person.id, "share", when)) : null;
    const session = key ? (await redeem(key.token!, phone, when)).session! : null;
    return {id: person.id, phone, session};
  };
  return {familyId, owner, viewer, ownerDevice, at, issue, redeem, login, add};
}

afterEach(async () => {
  for (const familyId of cleanup) await tx(familyId, (t) => t.delete(families).where(eq(families.id, familyId)));
  cleanup.clear();
});

it.each(["unredeemed key", "PIN descendant", "appointment"])("locks down the family after an organizer dispute with a %s takeover", async (chain) => {
  const f = await fixture();
  const untouched = await fixture();
  const co = await f.add("Co-organizer");
  const safe = await f.add("Safe member");
  const changed = await f.add("Recent member", true, f.at(4));
  if (chain !== "appointment") await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const oldPasskey = secret();
  const newPasskey = secret();
  await tx(f.familyId, (t) => t.insert(passkeys).values([
    {familyId: f.familyId, personId: safe.id, id: oldPasskey, deviceHash: safe.phone.hash, publicKey: "fixture", counter: "0", enrolledAt: f.at(1)},
    {familyId: f.familyId, personId: co.id, id: newPasskey, deviceHash: co.phone.hash, publicKey: "fixture", counter: "0", enrolledAt: f.at(4)},
  ]));
  const intruder = (await f.login(f.viewer.personId, device(), f.at(3))).session!;
  const intruderViewer = (await resolve(intruder.cookie))!;
  let takeover;
  if (chain === "appointment") {
    await tx(f.familyId, (t) => changeCoOrganizer(t, intruderViewer, co.id, f.at(4)));
    takeover = requireIssuedKey(await f.issue((await resolve(co.session!.cookie))!, f.viewer.personId, "reset", f.at(5)));
  } else {
    const reset = requireIssuedKey(await f.issue(intruderViewer, co.id, "reset", f.at(4)));
    if (chain === "PIN descendant") {
      await f.redeem(reset.token!, device(), f.at(5), replacementPin);
      const descendant = (await f.login(co.id, device(), f.at(6), replacementPin)).session!;
      takeover = requireIssuedKey(await f.issue((await resolve(descendant.cookie))!, f.viewer.personId, "reset", f.at(7)));
    } else takeover = reset;
  }
  const pending = requireIssuedKey(await f.issue(f.viewer, safe.id, "reset", f.at(8)));
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, f.viewer, eventId, f.at(9)))).resolves.toBe("lockdown");
  const storedSessions = await tx(f.familyId, (t) => t.select().from(sessions));
  expect(storedSessions.every(({revokedAt}) => revokedAt !== null)).toBe(true);
  expect(storedSessions.find(({id}) => id === intruder.id)?.trusted).toBe(false);
  expect(storedSessions.find(({id}) => id === safe.session!.id)?.trusted).toBe(true);
  await expect(resolve(f.owner.cookie)).resolves.toBeNull();
  await expect(resolve(co.session!.cookie)).resolves.toBeNull();
  await expect(resolve(safe.session!.cookie)).resolves.toBeNull();
  await expect(resolve(untouched.owner.cookie)).resolves.toMatchObject({familyId: untouched.familyId});
  await expect(f.redeem(takeover.token!, device(), f.at(10), replacementPin)).resolves.toEqual({error: "unavailable"});
  await expect(f.redeem(pending.token!, device(), f.at(10))).resolves.toEqual({error: "unavailable"});
  const credentials = await tx(f.familyId, (t) => t.select().from(passkeys));
  expect(credentials.find(({id}) => id === oldPasskey)?.revokedAt).toBeNull();
  expect(credentials.find(({id}) => id === newPasskey)?.revokedAt).toEqual(f.at(9));
  const members = await tx(f.familyId, (t) => t.select().from(people));
  expect(members.find(({id}) => id === changed.id)?.needsNewKey).toBe(true);
  expect(members.find(({id}) => id === safe.id)?.needsNewKey).toBe(false);
  expect(members.find(({id}) => id === co.id)?.role).toBe(chain === "appointment" ? "member" : "co_organizer");
  const [recentPin] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, changed.id)));
  expect(recentPin.pinHash).toBeNull();
  const [organizerPin] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, f.viewer.personId)));
  expect(organizerPin.pinHash).toBeNull();
  await expect(f.login(changed.id, device(), f.at(10))).resolves.toEqual({error: "needsNewKey"});
  await expect(f.login(f.viewer.personId, device(), f.at(10))).resolves.toEqual({error: "needsNewKey"});
  const returned = (await f.login(safe.id, device(), f.at(10))).session!;
  const returnedViewer = (await resolve(returned.cookie))!;
  const view = await tx(f.familyId, (t) => account(t, returnedViewer));
  expect(view.activity.filter(({kind}) => kind === "familyLockdown")).toHaveLength(1);
  if (chain === "appointment") {
    const formerCo = (await f.login(co.id, device(), f.at(10))).session!;
    await expect(f.issue((await resolve(formerCo.cookie))!, f.viewer.personId, "reset", f.at(10))).resolves.toEqual({error: "forbidden"});
  }
  const {stdout} = await promisify(execFile)("pnpm", ["--silent", "admin:organizer-key", f.familyId], {
    env: {...process.env, DATABASE_ADMIN_URL: process.env.DATABASE_URL, AUTH_SECRET: pepper, AUTH_ORIGIN: "https://exchange.example"},
  });
  const token = new URL(JSON.parse(stdout).url).pathname.split("~")[1];
  const recovery = (await f.redeem(token, device(), f.at(11), replacementPin)).session!;
  const organizer = (await resolve(recovery.cookie))!;
  expect(organizer).toMatchObject({personId: f.viewer.personId, isOrganizer: true});
  const [restored] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, organizer.personId)));
  expect(restored.needsNewKey).toBe(false);
}, 15000);

it("preserves keys from historical issuing sessions during a member dispute", async () => {
  const f = await fixture();
  const formerCo = await f.add("Former co-organizer");
  const recipient = await f.add("Recipient", false);
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, formerCo.id, f.at(1)));
  const oldViewer = (await resolve(formerCo.session!.cookie))!;
  const historical = requireIssuedKey(await f.issue(oldViewer, recipient.id, "print", f.at(2)));
  await tx(f.familyId, (t) => endSessions(t, oldViewer, f.at(3), true));
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, null, f.at(4)));
  const reporter = (await f.login(formerCo.id, device(), f.at(5))).session!;
  const reporterViewer = (await resolve(reporter.cookie))!;
  const intruder = (await f.login(formerCo.id, formerCo.phone, f.at(6))).session!;
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporterViewer, eventId, f.at(7)))).resolves.toBe(true);
  await expect(resolve(intruder.cookie)).resolves.toBeNull();
  await expect(resolve(reporter.cookie)).resolves.toMatchObject({personId: formerCo.id});
  await expect(resolve(f.owner.cookie)).resolves.toMatchObject({isOrganizer: true});
  const [stored] = await tx(f.familyId, (t) => t.select().from(personalKeys).where(eq(personalKeys.id, historical.id!)));
  expect(stored.revokedAt).toBeNull();
  const joined = (await f.redeem(historical.token!, device(), f.at(8))).session!;
  await expect(resolve(joined.cookie)).resolves.toMatchObject({personId: recipient.id});
});

it("applies family lockdown when the reported account is a co-organizer", async () => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const reporter = (await resolve(co.session!.cookie))!;
  const intruder = (await f.login(co.id, device(), f.at(3))).session!;
  const key = requireIssuedKey(await f.issue((await resolve(intruder.cookie))!, f.viewer.personId, "reset", f.at(4)));
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(5)))).resolves.toBe("lockdown");
  for (const session of [f.owner, co.session!, intruder]) await expect(resolve(session.cookie)).resolves.toBeNull();
  await expect(f.redeem(key.token!, device(), f.at(6))).resolves.toEqual({error: "unavailable"});
});

it("requires a fresh co-organizer key and keeps the old PIN invalid after recovery", async () => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  const safe = await f.add("Unaffected member");
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const reporter = (await resolve(co.session!.cookie))!;
  const badPhone = device();
  const intruder = (await f.login(co.id, badPhone, f.at(3))).session!;
  const intruderViewer = (await resolve(intruder.cookie))!;
  const takeover = requireIssuedKey(await f.issue(intruderViewer, f.viewer.personId, "reset", f.at(4)));
  const [before] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, co.id)));
  expect(before.newDevicesLocked).toBe(false);
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(5)))).resolves.toBe("lockdown");
  const [credential] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, co.id)));
  expect(credential).toMatchObject({pinHash: null, changedAt: before.changedAt, newDevicesLocked: true});
  const [person] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, co.id)));
  expect(person).toMatchObject({role: "co_organizer", needsNewKey: true});
  for (const session of [f.owner, co.session!, intruder, safe.session!]) await expect(resolve(session.cookie)).resolves.toBeNull();
  for (const phone of [badPhone, co.phone, device()]) await expect(f.login(co.id, phone, f.at(6))).resolves.toEqual({error: "needsNewKey"});
  await expect(f.issue(intruderViewer, f.viewer.personId, "reset", f.at(6))).resolves.toEqual({error: "forbidden"});
  await expect(f.redeem(takeover.token!, badPhone, f.at(6))).resolves.toEqual({error: "unavailable"});
  const unaffected = (await f.login(safe.id, device(), f.at(6))).session!;
  await expect(resolve(unaffected.cookie)).resolves.toMatchObject({personId: safe.id, isOrganizer: false});
  const recovery = await tx(f.familyId, (t) => issueOrganizerKey(t, f.familyId, pepper, f.at(7)));
  const ownerPhone = device();
  const owner = (await f.redeem(recovery.token!, ownerPhone, f.at(8), replacementPin)).session!;
  const organizer = (await resolve(owner.cookie))!;
  const coKey = requireIssuedKey(await f.issue(organizer, co.id, "reset", f.at(9)));
  const recovered = (await f.redeem(coKey.token!, co.phone, f.at(10), replacementPin)).session!;
  const coViewer = (await resolve(recovered.cookie))!;
  expect(coViewer).toMatchObject({personId: co.id, isOrganizer: true});
  const [restored] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, co.id)));
  expect(restored.needsNewKey).toBe(false);
  await expect(f.login(co.id, badPhone, f.at(11))).resolves.toEqual({error: "invalidPin"});
  const knownPhone = (await f.login(co.id, co.phone, f.at(12), replacementPin)).session!;
  await expect(resolve(knownPhone.cookie)).resolves.toMatchObject({personId: co.id, isOrganizer: true});
  await expect(f.login(co.id, badPhone, f.at(13))).resolves.toEqual({error: "invalidPin"});
  await expect(f.login(f.viewer.personId, badPhone, f.at(13))).resolves.toEqual({error: "invalidPin"});
  const ownerReturned = (await f.login(f.viewer.personId, ownerPhone, f.at(14), replacementPin)).session!;
  await expect(resolve(ownerReturned.cookie)).resolves.toMatchObject({isOrganizer: true});
  await expect(f.login(f.viewer.personId, badPhone, f.at(15))).resolves.toEqual({error: "invalidPin"});
});

it("uses the earliest disputed session as the cutoff across successive lockdowns", async () => {
  const f = await fixture();
  const safe = await f.add("Member", true, f.at(2.5));
  const passkeyId = secret();
  await tx(f.familyId, (t) => t.insert(passkeys).values({
    familyId: f.familyId, personId: safe.id, id: passkeyId, deviceHash: safe.phone.hash,
    publicKey: "fixture", counter: "0", enrolledAt: f.at(2.5),
  }));
  const earlier = (await f.login(f.viewer.personId, device(), f.at(2))).session!;
  const later = (await f.login(f.viewer.personId, device(), f.at(3))).session!;
  const eventFor = async (id: string) => (await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, id), eq(authEvents.kind, "newDevice"),
  ))))[0].id;
  await expect(tx(f.familyId, async (t) => disputeEvent(t, f.viewer, await eventFor(later.id), f.at(4)))).resolves.toBe("lockdown");
  const [preserved] = await tx(f.familyId, (t) => t.select().from(passkeys).where(eq(passkeys.id, passkeyId)));
  expect(preserved.revokedAt).toBeNull();
  const {stdout} = await promisify(execFile)("pnpm", ["--silent", "admin:organizer-key", f.familyId], {
    env: {...process.env, DATABASE_ADMIN_URL: process.env.DATABASE_URL, AUTH_SECRET: pepper, AUTH_ORIGIN: "https://exchange.example"},
  });
  const recovered = (await f.redeem(new URL(JSON.parse(stdout).url).pathname.split("~")[1], device(), f.at(5))).session!;
  const organizer = (await resolve(recovered.cookie))!;
  await expect(tx(f.familyId, async (t) => disputeEvent(t, organizer, await eventFor(earlier.id), f.at(6)))).resolves.toBe("lockdown");
  const [revoked] = await tx(f.familyId, (t) => t.select().from(passkeys).where(eq(passkeys.id, passkeyId)));
  expect(revoked.revokedAt).toEqual(f.at(6));
  const [credential] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, safe.id)));
  expect(credential.pinHash).toBeNull();
});

it.each([
  {role: "organizer", kind: "resetPreparedWithoutRequest"},
  {role: "organizer", kind: "resetSent"},
  {role: "co-organizer", kind: "resetPreparedWithoutRequest"},
  {role: "co-organizer", kind: "resetSent"},
] as const)("locks down an unredeemed $role key reported through $kind activity", async ({role, kind}) => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const reporter = role === "organizer" ? f.viewer : (await resolve(co.session!.cookie))!;
  const intruder = (await f.login(reporter.personId, device(), f.at(3))).session!;
  const intruderViewer = (await resolve(intruder.cookie))!;
  const recent = await f.add("Recent member", true, f.at(3.5));
  const selfReset = requireIssuedKey(await f.issue(intruderViewer, reporter.personId, "reset", f.at(4)));
  const takeover = requireIssuedKey(await f.issue(intruderViewer, role === "organizer" ? co.id : f.viewer.personId, "reset", f.at(5)));
  if (kind === "resetSent") await expect(tx(f.familyId, (t) => markKeySent(t, intruderViewer, selfReset.id!, f.at(5)))).resolves.toBe(true);
  const [key] = await tx(f.familyId, (t) => t.select().from(personalKeys).where(eq(personalKeys.id, selfReset.id!)));
  expect(key.usedSessionId).toBeNull();
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.keyId, selfReset.id!), eq(authEvents.kind, kind),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(6)))).resolves.toBe("lockdown");
  for (const session of [f.owner, co.session!, intruder]) await expect(resolve(session.cookie)).resolves.toBeNull();
  for (const reset of [selfReset, takeover]) await expect(f.redeem(reset.token!, device(), f.at(7))).resolves.toEqual({error: "unavailable"});
  const [record] = await tx(f.familyId, (t) => t.select().from(sessionDisputes).where(eq(sessionDisputes.eventId, eventId)));
  expect(record.disputedSessionId).toBe(intruder.id);
  const [member] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, recent.id)));
  expect(member.needsNewKey).toBe(true);
});

it("locks down an organizer key report with no issuing or redeeming session", async () => {
  const f = await fixture();
  const recovery = await tx(f.familyId, (t) => issueOrganizerKey(t, f.familyId, pepper, f.at(4)));
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(eq(authEvents.keyId, recovery.id!)));
  await expect(tx(f.familyId, (t) => disputeEvent(t, f.viewer, eventId, f.at(5)))).resolves.toBe("lockdown");
  await expect(resolve(f.owner.cookie)).resolves.toBeNull();
  await expect(f.redeem(recovery.token!, device(), f.at(6))).resolves.toEqual({error: "unavailable"});
});

it("preserves known-phone PIN recovery and previous device restrictions through lockdown", async () => {
  const f = await fixture();
  const member = await f.add("PIN-only member");
  const badPhone = device();
  const badSession = (await f.login(member.id, badPhone, f.at(1))).session!;
  const [{id: memberEvent}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, badSession.id), eq(authEvents.kind, "newDevice"),
  )));
  const knownSession = (await f.login(member.id, member.phone, f.at(1.5))).session!;
  const reporter = (await resolve(knownSession.cookie))!;
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, memberEvent, f.at(2)))).resolves.toBe(true);
  await tx(f.familyId, (t) => t.update(sessions).set({expiresAt: f.at(3)}).where(eq(sessions.id, member.session!.id)));
  const intruder = (await f.login(f.viewer.personId, device(), f.at(4))).session!;
  const [{id: organizerEvent}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, f.viewer, organizerEvent, f.at(5)))).resolves.toBe("lockdown");
  const stored = await tx(f.familyId, (t) => t.select().from(sessions).where(eq(sessions.personId, member.id)));
  expect(stored.find(({id}) => id === knownSession.id)).toMatchObject({revokedAt: f.at(5), trusted: true});
  expect(stored.find(({id}) => id === badSession.id)?.trusted).toBe(false);
  await expect(resolve(knownSession.cookie)).resolves.toBeNull();
  const [credential] = await tx(f.familyId, (t) => t.select().from(pinCredentials).where(eq(pinCredentials.personId, member.id)));
  expect(credential.newDevicesLocked).toBe(true);
  expect(credential.pinHash).not.toBeNull();
  await expect(f.login(member.id, badPhone, f.at(6))).resolves.toEqual({error: "newDevicesLocked"});
  await expect(f.login(member.id, device(), f.at(6))).resolves.toEqual({error: "newDevicesLocked"});
  const returned = (await f.login(member.id, member.phone, f.at(6))).session!;
  await expect(resolve(returned.cookie)).resolves.toMatchObject({personId: member.id});
});

it("omits operator-only PIN reset requests after lockdown while keeping member requests", async () => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const coViewer = (await resolve(co.session!.cookie))!;
  const intruder = (await f.login(f.viewer.personId, device(), f.at(3))).session!;
  const member = await f.add("Recent member", true, f.at(4));
  for (const personId of [f.viewer.personId, member.id]) {
    await expect(tx(f.familyId, (t) => requestPinReset(t, f.familyId, personId, device(), f.at(5))))
      .resolves.toEqual({success: "resetRequested"});
  }
  await expect(tx(f.familyId, (t) => waitingPinResets(t, coViewer)))
    .resolves.toEqual(expect.arrayContaining([
      {personId: f.viewer.personId, name: "Organizer", at: f.at(5)},
      {personId: member.id, name: "Recent member", at: f.at(5)},
    ]));
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, f.viewer, eventId, f.at(9)))).resolves.toBe("lockdown");
  const returned = (await f.login(co.id, co.phone, f.at(10))).session!;
  const viewer = (await resolve(returned.cookie))!;
  await expect(f.issue(viewer, f.viewer.personId, "reset", f.at(10)))
    .resolves.toEqual({error: "operatorRecovery"});
  await expect(f.login(member.id, member.phone, f.at(10))).resolves.toEqual({error: "needsNewKey"});
  await expect(tx(f.familyId, (t) => waitingPinResets(t, viewer)))
    .resolves.toEqual([{personId: member.id, name: "Recent member", at: f.at(5)}]);
});

it("keeps an unchanged co-organizer appointment's original grant time through lockdown", async () => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const intruder = (await f.login(f.viewer.personId, device(), f.at(3))).session!;
  await expect(tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(4)))).resolves.toBeNull();
  const [before] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, co.id)));
  expect(before.coOrganizerGrantedAt).toEqual(f.at(1));
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, intruder.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, f.viewer, eventId, f.at(5)))).resolves.toBe("lockdown");
  const [after] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, co.id)));
  expect(after).toMatchObject({role: "co_organizer", coOrganizerGrantedAt: f.at(1)});
});

it.each(["resetPreparedWithoutRequest", "resetSent"] as const)("roots a redeemed key's %s report at its issuing session", async (kind) => {
  const f = await fixture();
  const delegate = await f.add("Independent account");
  const intruder = (await f.login(f.viewer.personId, device(), f.at(3))).session!;
  const intruderViewer = (await resolve(intruder.cookie))!;
  await tx(f.familyId, (t) => changeCoOrganizer(t, intruderViewer, delegate.id, f.at(4)));
  const reset = requireIssuedKey(await f.issue(intruderViewer, f.viewer.personId, "reset", f.at(5)));
  if (kind === "resetSent") await expect(tx(f.familyId, (t) => markKeySent(t, intruderViewer, reset.id!, f.at(5.5)))).resolves.toBe(true);
  const redeemed = (await f.redeem(reset.token!, device(), f.at(6), replacementPin)).session!;
  const recovery = await tx(f.familyId, (t) => issueOrganizerKey(t, f.familyId, pepper, f.at(7)));
  const restored = (await f.redeem(recovery.token!, device(), f.at(8))).session!;
  const reporter = (await resolve(restored.cookie))!;
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.keyId, reset.id!), eq(authEvents.kind, kind),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(9)))).resolves.toBe("lockdown");
  const [record] = await tx(f.familyId, (t) => t.select().from(sessionDisputes).where(eq(sessionDisputes.eventId, eventId)));
  expect(record.disputedSessionId).toBe(intruder.id);
  const [member] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, delegate.id)));
  expect(member).toMatchObject({role: "member", coOrganizerGrantedAt: null, needsNewKey: false});
  for (const session of [intruder, redeemed, restored, delegate.session!]) await expect(resolve(session.cookie)).resolves.toBeNull();
  const [descendant] = await tx(f.familyId, (t) => t.select().from(sessions).where(eq(sessions.id, redeemed.id)));
  expect(descendant.trusted).toBe(false);
  const operatorKey = await tx(f.familyId, (t) => issueOrganizerKey(t, f.familyId, pepper, f.at(10)));
  const organizer = (await f.redeem(operatorKey.token!, device(), f.at(11))).session!;
  await expect(resolve(organizer.cookie)).resolves.toMatchObject({isOrganizer: true});
  const returned = (await f.login(delegate.id, device(), f.at(12))).session!;
  const formerDelegate = (await resolve(returned.cookie))!;
  expect(formerDelegate.isOrganizer).toBe(false);
  await expect(f.issue(formerDelegate, f.viewer.personId, "reset", f.at(13))).resolves.toEqual({error: "forbidden"});
});

it("roots a member's key-issuance report at the manager who issued it", async () => {
  const f = await fixture();
  const co = await f.add("Co-organizer");
  const member = await f.add("Recipient", false);
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, co.id, f.at(1)));
  const issuerSession = (await f.login(co.id, device(), f.at(3))).session!;
  const issuer = (await resolve(issuerSession.cookie))!;
  const key = requireIssuedKey(await f.issue(issuer, member.id, "print", f.at(4)));
  const redeemed = (await f.redeem(key.token!, member.phone, f.at(5))).session!;
  const reporter = (await resolve(redeemed.cookie))!;
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.keyId, key.id!), eq(authEvents.kind, "keyPrepared"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(6)))).resolves.toBe("lockdown");
  const [record] = await tx(f.familyId, (t) => t.select().from(sessionDisputes).where(eq(sessionDisputes.eventId, eventId)));
  expect(record.disputedSessionId).toBe(issuerSession.id);
  for (const session of [f.owner, issuerSession, redeemed]) await expect(resolve(session.cookie)).resolves.toBeNull();
});

it("locks down when a causal successor held organizer authority before delegating it elsewhere", async () => {
  const f = await fixture();
  const member = await f.add("Compromised member");
  const independent = await f.add("Independent account");
  const phone = device();
  const reported = (await f.login(member.id, phone, f.at(3))).session!;
  const reportedViewer = (await resolve(reported.cookie))!;
  await expect(tx(f.familyId, (t) => endSessions(t, reportedViewer, f.at(4), false))).resolves.toBe(true);
  const successor = (await f.login(member.id, phone, f.at(5))).session!;
  await tx(f.familyId, (t) => changeCoOrganizer(t, f.viewer, member.id, f.at(6)));
  const successorViewer = (await resolve(successor.cookie))!;
  await tx(f.familyId, (t) => changeCoOrganizer(t, successorViewer, independent.id, f.at(7)));
  const issuer = (await resolve(independent.session!.cookie))!;
  const takeover = requireIssuedKey(await f.issue(issuer, f.viewer.personId, "reset", f.at(8)));
  const [original] = await tx(f.familyId, (t) => t.select().from(sessions).where(eq(sessions.id, reported.id)));
  const [descendant] = await tx(f.familyId, (t) => t.select().from(sessions).where(eq(sessions.id, successor.id)));
  expect(original.hadOrganizerAccess).toBe(false);
  expect(descendant.hadOrganizerAccess).toBe(true);
  const reporter = (await resolve(member.session!.cookie))!;
  expect(reporter.isOrganizer).toBe(false);
  const [{id: eventId}] = await tx(f.familyId, (t) => t.select().from(authEvents).where(and(
    eq(authEvents.sessionId, reported.id), eq(authEvents.kind, "newDevice"),
  )));
  await expect(tx(f.familyId, (t) => disputeEvent(t, reporter, eventId, f.at(9)))).resolves.toBe("lockdown");
  for (const session of [f.owner, reported, successor, independent.session!, member.session!]) await expect(resolve(session.cookie)).resolves.toBeNull();
  await expect(f.redeem(takeover.token!, device(), f.at(10))).resolves.toEqual({error: "unavailable"});
  const returned = (await f.login(independent.id, device(), f.at(10))).session!;
  await expect(resolve(returned.cookie)).resolves.toMatchObject({isOrganizer: false});
  const [formerDelegate] = await tx(f.familyId, (t) => t.select().from(people).where(eq(people.id, independent.id)));
  expect(formerDelegate).toMatchObject({role: "member", coOrganizerGrantedAt: null});
});

it("accepts slow PIN entry only for the exact key and device bound into a typed-code preview", async () => {
  const f = await fixture();
  const first = await f.add("First", false);
  const second = await f.add("Second", false);
  const one = requireIssuedKey(await f.issue(f.viewer, first.id, "print"));
  const two = requireIssuedKey(await f.issue(f.viewer, second.id, "print"));
  const phone = device();
  const previewedAt = new Date();
  const proof = createCodePreview(pepper, f.familyId, {id: one.id!, personId: first.id}, one.code!, phone.hash);
  const redeem = (value: string, preview: string | null, chosenDevice = phone, at = f.at(1)) => tx(f.familyId, (t) => redeemKey(t, {
    familyId: f.familyId, value, typed: true, preview, pin, confirmation: pin, pepper, device: chosenDevice, currentViewer: null, now: at,
  }));
  await expect(redeem(two.code!, proof)).resolves.toEqual({error: "previewAgain"});
  await expect(redeem(one.code!, proof, device())).resolves.toEqual({error: "previewAgain"});
  await expect(redeem(one.code!, null)).resolves.toEqual({error: "previewAgain"});
  await expect(redeem(one.code!, `${proof.slice(0, -1)}${proof.endsWith("0") ? "1" : "0"}`)).resolves.toEqual({error: "previewAgain"});
  const joined = (await redeem(one.code!, proof, phone, new Date(previewedAt.getTime() + 30 * 60_000))).session!;
  await expect(resolve(joined.cookie)).resolves.toMatchObject({personId: first.id});
  const [other] = await tx(f.familyId, (t) => t.select().from(personalKeys).where(eq(personalKeys.id, two.id!)));
  expect(other.usedAt).toBeNull();
});
