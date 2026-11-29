import {createHmac, randomUUID} from "node:crypto";
import {and, count, desc, eq, gt, isNotNull, isNull, ne, sql} from "drizzle-orm";
import type {FamilyTransaction} from "../db/database";
import {families, people, participants} from "../db/schema";
import type {Viewer} from "./index";
import {authEvents, authLimits, passkeys, personalKeys, pinCredentials, pinResetRequests, sessions} from "./schema";
import {createSession, digest, revalidateViewer, seasonSeconds, uuidPattern} from "./session";
import {clearedAttempts, day, failedAttempt, hashPin, keyedHash, pinProblem, verifyPin} from "./pin";
import {validCodePreview} from "./code-preview";
import {organizerContacts, peopleWithFaceId} from "./account";
import {recordUsedKeyOpening} from "./used-key-notice";

export type DeviceKind = "iphone" | "ipad" | "android" | "computer" | "other";
export type Device = {hash: string; kind: DeviceKind; network: string | null};
export type KeyKind = typeof personalKeys.$inferInsert.kind;
export const codeAlphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const keyCodePattern = new RegExp(`^[${codeAlphabet}]{6}$`);
export const keyTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export type KeyOpening = {value: string; typed: boolean; openingId: string};
type SessionKeyOpening = KeyOpening & {pepper: string};

class InvalidKeyOpening extends Error {}

/**
 * A key's link token and card code are derived from its random id with the server's pepper, so the
 * same unused key can be shown again when its Send row is reopened, without storing either value.
 * Only their hashes are stored. This adds no exposure: anyone holding both the database and the
 * pepper could already recover an unused key's six-character code from its keyed hash.
 */
function keyMaterial(pepper: string, purpose: string, familyId: string, keyId: string, attempt = 0) {
  return createHmac("sha256", pepper).update(purpose).update("\0").update(`${familyId}.${keyId}.${attempt}`).digest();
}

export function keyToken(pepper: string, familyId: string, keyId: string) {
  return keyMaterial(pepper, "key-token", familyId, keyId).toString("base64url");
}

/** Six characters from the code alphabet, by rejection sampling so every character is equally likely. */
export function keyCode(pepper: string, familyId: string, keyId: string, attempt: number) {
  const limit = 256 - (256 % codeAlphabet.length);
  let code = "";
  for (let round = 0; code.length < 6; round++) {
    for (const byte of keyMaterial(pepper, `key-code.${round}`, familyId, keyId, attempt)) {
      if (byte < limit) code += codeAlphabet[byte % codeAlphabet.length];
      if (code.length === 6) break;
    }
  }
  return code;
}

const codeAttempts = 5;

export function parseLinkKey(value: string) {
  const [familyId, token, extra] = value.split("~");
  return extra === undefined && uuidPattern.test(familyId) && keyTokenPattern.test(token ?? "")
    ? {familyId, token} : null;
}

export async function lockFamily(tx: FamilyTransaction, familyId: string) {
  const [family] = await tx.select({id: families.id}).from(families).where(eq(families.id, familyId)).for("update");
  return Boolean(family);
}

export async function activePerson(tx: FamilyTransaction, familyId: string, personId: string) {
  const [person] = await tx.select().from(people).where(and(
    eq(people.familyId, familyId), eq(people.id, personId), isNull(people.removedAt),
  ));
  return person;
}

export async function isManager(tx: FamilyTransaction, viewer: Viewer) {
  const current = await revalidateViewer(tx, viewer);
  return Boolean(current?.isOrganizer && current.actingAs === current.personId);
}

const credentialFor = (familyId: string, personId: string) =>
  and(eq(pinCredentials.familyId, familyId), eq(pinCredentials.personId, personId));

async function credential(tx: FamilyTransaction, familyId: string, personId: string) {
  const [row] = await tx.select().from(pinCredentials).where(credentialFor(familyId, personId));
  return row;
}

export async function clearAttempts(tx: FamilyTransaction, familyId: string, personId: string) {
  await tx.update(pinCredentials).set(clearedAttempts).where(credentialFor(familyId, personId));
}

async function throttle(tx: FamilyTransaction, familyId: string, name: string, maximum: number, window: number, now: Date) {
  const [row] = await tx.select().from(authLimits).where(and(eq(authLimits.familyId, familyId), eq(authLimits.bucket, name)));
  const current = row && now.getTime() - row.windowStartedAt.getTime() < window;
  if (current && row.count >= maximum) return false;
  const values = {count: current ? row.count + 1 : 1, windowStartedAt: current ? row.windowStartedAt : now};
  await tx.insert(authLimits).values({familyId, bucket: name, ...values})
    .onConflictDoUpdate({target: [authLimits.familyId, authLimits.bucket], set: values});
  return true;
}

export async function allowCodeTry(tx: FamilyTransaction, familyId: string, device: Device, now: Date) {
  // Six characters need a database-backed ceiling even when a browser changes cookies.
  if (device.network && !await throttle(tx, familyId, `code:${device.network}`, 12, 60 * 60_000, now)) return false;
  return throttle(tx, familyId, "code", 120, 60 * 60_000, now);
}

export async function lookupKey(tx: FamilyTransaction, familyId: string, pepper: string, value: string, typed = false) {
  const hash = typed ? keyedHash(pepper, "key-code", `${familyId}.${value}`) : digest(value);
  const [row] = await tx.select().from(personalKeys).where(and(
    eq(personalKeys.familyId, familyId), eq(typed ? personalKeys.codeHash : personalKeys.tokenHash, hash),
  ));
  return row;
}

/** How long a relative may stay signed in on someone else's phone: one sitting, then it is the owner's again. */
export const lendSeconds = 30 * 60;

export async function inspectKey(tx: FamilyTransaction, familyId: string, token: string, now: Date, pepper?: string) {
  const key = await lookupKey(tx, familyId, pepper ?? "", token, Boolean(pepper));
  if (!key) return null;
  return describeKey(tx, key, now);
}

export async function describeKey(tx: FamilyTransaction, key: typeof personalKeys.$inferSelect, now: Date) {
  const {familyId} = key;
  const person = await activePerson(tx, familyId, key.personId);
  if (!person || person.helperId) return null;
  const [family] = await tx.select({name: families.name}).from(families).where(eq(families.id, familyId));
  const [usedDevice] = key.usedSessionId ? await tx.select({kind: sessions.deviceKind}).from(sessions)
    .where(and(eq(sessions.familyId, familyId), eq(sessions.id, key.usedSessionId))) : [];
  return {
    id: key.id,
    personId: person.id, name: person.displayName, familyName: family.name,
    usedAt: key.usedAt, usedDevice: usedDevice?.kind,
    available: !key.revokedAt && !key.usedAt && key.expiresAt > now,
    /** A first key, which can also be opened on a relative's signed-in phone; a replacement key cannot. */
    first: key.kind !== "reset",
    /** Whether a used key's PIN screen may offer Face ID instead. */
    faceId: key.usedAt ? (await peopleWithFaceId(tx, familyId, [person.id])).has(person.id) : false,
  };
}

/**
 * Prepares a person's key. Reopening their Send row shows the same still-unused key again, with no
 * new key and no new notice to them, unless `replace` asks for a new one (which retires the old one).
 * A PIN reset always prepares a new key.
 */
export async function issueKey(
  tx: FamilyTransaction, viewer: Viewer, personId: string, kind: KeyKind, pepper: string, now: Date, replace = false,
) {
  const {familyId} = viewer;
  await lockFamily(tx, familyId);
  if (!await isManager(tx, viewer)) return {error: "forbidden"} as const;
  const person = await activePerson(tx, familyId, personId);
  if (!person || person.helperId || (viewer.personId === personId && kind !== "reset")) return {error: "unavailable"} as const;
  if (person.role === "organizer" && person.needsNewKey) return {error: "operatorRecovery"} as const;
  return prepareKey(tx, familyId, person, viewer.personId, viewer.sessionId, kind, pepper, now, replace);
}

export async function issueOrganizerKey(tx: FamilyTransaction, familyId: string, pepper: string, now: Date) {
  if (!await lockFamily(tx, familyId)) return {error: "unavailable"} as const;
  const [organizer] = await tx.select().from(people).where(and(
    eq(people.familyId, familyId), isNull(people.removedAt), eq(people.role, "organizer"),
  ));
  if (!organizer || organizer.helperId) return {error: "unavailable"} as const;
  return prepareKey(tx, familyId, organizer, organizer.id, null, "reset", pepper, now);
}

function keyLifetime(kind: KeyKind) {
  return kind === "qr" ? 10 * 60_000 : kind === "reset" ? 7 * day : seasonSeconds * 1000;
}

/**
 * The latest unused key of this kind for the person that this same sign-in prepared, when it is still
 * good for at least half its life. Only the same session's keys come back, so a key prepared from a
 * sign-in later reported as not theirs is never handed out again from another one.
 */
async function reusableKey(
  tx: FamilyTransaction, familyId: string, personId: string, issuedBy: string, issuedBySessionId: string, kind: KeyKind,
  pepper: string, now: Date,
) {
  const [key] = await tx.select().from(personalKeys).where(and(
    eq(personalKeys.familyId, familyId), eq(personalKeys.personId, personId), eq(personalKeys.issuedBy, issuedBy),
    eq(personalKeys.issuedBySessionId, issuedBySessionId),
    eq(personalKeys.kind, kind), isNull(personalKeys.usedAt), isNull(personalKeys.revokedAt),
    gt(personalKeys.expiresAt, new Date(now.getTime() + keyLifetime(kind) / 2)),
  )).orderBy(desc(personalKeys.createdAt)).limit(1);
  if (!key) return null;
  const token = keyToken(pepper, familyId, key.id);
  // keys made before tokens were derived cannot be shown again
  if (digest(token) !== key.tokenHash) return null;
  for (let attempt = 0; attempt < codeAttempts; attempt++) {
    const code = keyCode(pepper, familyId, key.id, attempt);
    if (keyedHash(pepper, "key-code", `${familyId}.${code}`) === key.codeHash) {
      return {id: key.id, token, code, expiresAt: key.expiresAt, sent: key.sentAt !== null};
    }
  }
  return null;
}

async function prepareKey(
  tx: FamilyTransaction, familyId: string, person: typeof people.$inferSelect, issuedBy: string, issuedBySessionId: string | null,
  kind: KeyKind, pepper: string, now: Date, replace = false,
) {
  const personId = person.id;
  const joined = await credential(tx, familyId, personId);
  if (Boolean(joined) !== (kind === "reset")) return {error: "unavailable"} as const;
  if (kind !== "reset" && !replace && issuedBySessionId) {
    const existing = await reusableKey(tx, familyId, personId, issuedBy, issuedBySessionId, kind, pepper, now);
    if (existing) {
      const {id, token, code, expiresAt, sent} = existing;
      return {id, token, code, name: person.displayName, language: person.language, expiresAt, sent, reused: true};
    }
  }

  const [request] = kind === "reset" ? await tx.select({id: pinResetRequests.id}).from(pinResetRequests)
    .where(and(eq(pinResetRequests.familyId, familyId), eq(pinResetRequests.personId, personId),
      isNull(pinResetRequests.answeredAt))).limit(1) : [];
  const id = randomUUID();
  const token = keyToken(pepper, familyId, id);
  const expiresAt = new Date(now.getTime() + keyLifetime(kind));
  for (let attempt = 0; attempt < codeAttempts; attempt++) {
    const code = keyCode(pepper, familyId, id, attempt);
    const [inserted] = await tx.insert(personalKeys).values({
      familyId, id, personId, issuedBy, issuedBySessionId, tokenHash: digest(token),
      codeHash: keyedHash(pepper, "key-code", `${familyId}.${code}`), kind, createdAt: now, expiresAt,
    }).onConflictDoNothing().returning({id: personalKeys.id});
    if (!inserted) continue;
    // a reset, or an asked-for replacement, retires the unused keys of its kind it replaces
    if (kind === "reset" || replace) {
      await tx.update(personalKeys).set({revokedAt: now}).where(and(
        eq(personalKeys.familyId, familyId), eq(personalKeys.personId, personId),
        eq(personalKeys.kind, kind), isNull(personalKeys.usedAt), isNull(personalKeys.revokedAt),
        ne(personalKeys.id, id),
      ));
    }
    const event = kind === "reset" ? (request ? "resetPrepared" : "resetPreparedWithoutRequest") : "keyPrepared";
    await tx.insert(authEvents).values({familyId, personId, keyId: id, kind: event, at: now});
    return {id, token, code, name: person.displayName, language: person.language, expiresAt, sent: false, reused: false};
  }
  throw new Error("Could not allocate a unique key code");
}

export async function markKeySent(tx: FamilyTransaction, viewer: Viewer, keyId: string, now: Date) {
  await lockFamily(tx, viewer.familyId);
  if (!await isManager(tx, viewer)) return false;
  const [key] = await tx.update(personalKeys).set({sentAt: now}).where(and(
    eq(personalKeys.familyId, viewer.familyId), eq(personalKeys.id, keyId), eq(personalKeys.issuedBy, viewer.personId),
    isNull(personalKeys.sentAt), isNull(personalKeys.revokedAt),
  )).returning({personId: personalKeys.personId, kind: personalKeys.kind});
  if (!key) {
    // sending a reopened key again is fine, and tells its owner nothing new
    const [sent] = await tx.select({id: personalKeys.id}).from(personalKeys).where(and(
      eq(personalKeys.familyId, viewer.familyId), eq(personalKeys.id, keyId), eq(personalKeys.issuedBy, viewer.personId),
      isNotNull(personalKeys.sentAt), isNull(personalKeys.revokedAt),
    ));
    return Boolean(sent);
  }
  const {familyId} = viewer;
  await tx.insert(authEvents).values({
    familyId, personId: key.personId, keyId, kind: key.kind === "reset" ? "resetSent" : "keySent", at: now,
  });
  return true;
}

export async function disputeUsedKey(
  tx: FamilyTransaction, familyId: string, value: string, typed: boolean, pepper: string, device: Device, now: Date,
) {
  if (!(typed ? keyCodePattern : keyTokenPattern).test(value)) return {error: "unavailable"} as const;
  if (!await lockFamily(tx, familyId)) return {error: "unavailable"} as const;
  if (typed && !await allowCodeTry(tx, familyId, device, now)) return {error: "tryLater"} as const;
  const key = await lookupKey(tx, familyId, pepper, value, typed);
  if (!key?.usedAt) return {error: "unavailable"} as const;
  const person = await activePerson(tx, familyId, key.personId);
  if (!person || person.helperId) return {error: "unavailable"} as const;
  const [existing] = await tx.select({id: authEvents.id}).from(authEvents).where(and(
    eq(authEvents.familyId, familyId), eq(authEvents.keyId, key.id), eq(authEvents.kind, "keyDisputed"),
  )).limit(1);
  if (!existing) await tx.insert(authEvents).values({
    familyId, personId: key.personId, keyId: key.id, sessionId: key.usedSessionId,
    kind: "keyDisputed", deviceKind: device.kind, at: now,
  });
  return {success: "keyDisputed"} as const;
}

export async function signInDevice(
  tx: FamilyTransaction, familyId: string, personId: string, device: Device, now: Date, passkeyId: string | null = null,
  reset = false, opening?: SessionKeyOpening,
) {
  let key: typeof personalKeys.$inferSelect | undefined;
  if (opening) {
    if (typeof opening.openingId !== "string" || !uuidPattern.test(opening.openingId)
      || typeof opening.typed !== "boolean" || typeof opening.value !== "string"
      || !(opening.typed ? keyCodePattern : keyTokenPattern).test(opening.value)) throw new InvalidKeyOpening();
    key = await lookupKey(tx, familyId, opening.pepper, opening.value, opening.typed);
    if (!key || key.personId !== personId || (!key.usedAt && !(reset && key.kind === "reset"))) throw new InvalidKeyOpening();
  }
  const remembered = await isTrustedDevice(tx, familyId, personId, device.hash, now);
  if (!reset) await tx.update(sessions).set({resetNoticeEligible: false}).where(and(
    eq(sessions.familyId, familyId), eq(sessions.personId, personId), eq(sessions.resetNoticeEligible, true),
  ));
  await tx.update(sessions).set({revokedAt: now}).where(and(
    eq(sessions.familyId, familyId), eq(sessions.personId, personId), eq(sessions.deviceHash, device.hash),
    isNull(sessions.revokedAt),
  ));
  const session = await createSession(tx, familyId, personId, device.hash, device.kind, now, passkeyId);
  if (!remembered) await tx.insert(authEvents).values({
    familyId, personId, sessionId: session.id, kind: "newDevice", deviceKind: device.kind, at: now,
  });
  const notice = key && opening ? await recordUsedKeyOpening(tx,
    reset ? {...key, usedAt: now, usedSessionId: session.id} : key, null, now, opening.openingId,
  ) : null;
  return {...session, queued: notice?.queued ?? false};
}

/**
 * Signs a relative in on the owner's phone, inside the owner's session (9.1 to 9.5): never trusted, never
 * remembered by the phone, and over within `lendSeconds` or as soon as the owner's session ends.
 */
async function lendDevice(
  tx: FamilyTransaction, familyId: string, personId: string, device: Device, lenderSessionId: string, now: Date,
) {
  const session = await createSession(tx, familyId, personId, device.hash, device.kind, now, null, {lenderSessionId, seconds: lendSeconds});
  await tx.insert(authEvents).values({familyId, personId, sessionId: session.id, kind: "newDevice", deviceKind: device.kind, at: now});
  return {...session, queued: false};
}

async function isTrustedDevice(tx: FamilyTransaction, familyId: string, personId: string, hash: string, now: Date) {
  const [row] = await tx.select({id: sessions.id}).from(sessions).where(and(
    eq(sessions.familyId, familyId), eq(sessions.personId, personId), eq(sessions.deviceHash, hash),
    eq(sessions.trusted, true), gt(sessions.expiresAt, now),
  )).limit(1);
  return Boolean(row);
}

export async function redeemKey(
  tx: FamilyTransaction, input: {
    familyId: string; value: string; typed: boolean; pepper: string; pin: string; confirmation: string;
    device: Device; currentViewer: Viewer | null; now: Date; preview?: string | null; openingId?: string;
    /** The key's person is here, using `currentViewer`'s phone: sign them in beside its owner. */
    lend?: boolean;
  },
) {
  const {familyId, value, typed, pepper, pin, confirmation, device, currentViewer, now} = input;
  const openingId = input.openingId ?? randomUUID();
  if (currentViewer?.borrowed) return {error: "otherPerson"} as const;
  const problem = pinProblem(pin, confirmation);
  if (problem) return {error: problem};
  if (!await lockFamily(tx, familyId)) return {error: "unavailable"} as const;
  if (typed) {
    if (!keyCodePattern.test(value)) return {error: "unavailable"} as const;
    if (!await allowCodeTry(tx, familyId, device, now)) return {error: "tryLater"} as const;
  } else if (!keyTokenPattern.test(value)) {
    return {error: "unavailable"} as const;
  }
  const key = await lookupKey(tx, familyId, pepper, value, typed);
  if (!key) return {error: "unavailable"} as const;
  if (typed && (typeof input.preview !== "string" || !validCodePreview(input.preview, pepper, familyId, key, value, device.hash))) {
    return {error: "previewAgain"} as const;
  }
  const person = await activePerson(tx, familyId, key.personId);
  if (!person || person.helperId) return {error: "unavailable"} as const;
  let lender: Awaited<ReturnType<typeof revalidateViewer>> = null;
  if (input.lend) {
    // only a first link key, on the same family's live, signed-in phone, and never inside another borrowed session
    lender = currentViewer && currentViewer.familyId === familyId && currentViewer.personId !== person.id && !typed
      && key.kind !== "reset" ? await revalidateViewer(tx, currentViewer) : null;
    if (!lender || lender.borrowed || lender.deviceHash !== device.hash) return {error: "otherPerson"} as const;
  } else if (currentViewer && (currentViewer.familyId !== familyId || currentViewer.personId !== person.id)) {
    return {error: "otherPerson"} as const;
  }
  if (key.usedAt) {
    const notice = await recordUsedKeyOpening(tx, key, currentViewer, now, openingId);
    return {error: "usedKey", usedAt: key.usedAt.toISOString(), openingId,
      noticeQueued: Boolean(notice), queued: notice?.queued ?? false} as const;
  }
  if (key.revokedAt || key.expiresAt <= now) return {error: "unavailable"} as const;
  const previous = await credential(tx, familyId, person.id);
  if (Boolean(previous) !== (key.kind === "reset")) return {error: "unavailable"} as const;

  const pinHash = await hashPin(pepper, pin);
  await tx.insert(pinCredentials).values({familyId, personId: person.id, pinHash, joinedAt: now, changedAt: now})
    .onConflictDoUpdate({target: [pinCredentials.familyId, pinCredentials.personId], set: {pinHash, changedAt: now, ...clearedAttempts}});
  await tx.update(people).set({needsNewKey: false}).where(and(eq(people.familyId, familyId), eq(people.id, person.id)));
  if (key.kind === "reset") {
    await tx.update(sessions).set({
      revokedAt: sql`coalesce(${sessions.revokedAt}, ${now})`, trusted: false,
      resetNoticeEligible: sql`${sessions.resetNoticeEligible} OR ${sessions.revokedAt} IS NULL`,
    }).where(and(
      eq(sessions.familyId, familyId), eq(sessions.personId, person.id),
    ));
    await tx.update(passkeys).set({revokedAt: now}).where(and(
      eq(passkeys.familyId, familyId), eq(passkeys.personId, person.id),
    ));
  }
  const session = lender
    ? await lendDevice(tx, familyId, person.id, device, lender.sessionId, now)
    : await signInDevice(tx, familyId, person.id, device, now, null, key.kind === "reset",
      key.kind === "reset" ? {value, typed, openingId, pepper} : undefined,
    );
  await tx.update(personalKeys).set({usedAt: now, usedSessionId: session.id}).where(and(
    eq(personalKeys.familyId, familyId), eq(personalKeys.id, key.id),
  ));
  await tx.update(personalKeys).set({revokedAt: now}).where(and(
    eq(personalKeys.familyId, familyId), eq(personalKeys.personId, person.id),
    isNull(personalKeys.usedAt), isNull(personalKeys.revokedAt),
  ));
  await tx.update(participants).set({joinedAt: now}).where(and(
    eq(participants.familyId, familyId), eq(participants.personId, person.id), isNull(participants.joinedAt),
  ));
  // any key opened answers the person's requests for help, the first one included
  await answerResetRequests(tx, familyId, person.id, now);
  await tx.insert(authEvents).values({
    familyId, personId: person.id, keyId: key.id, sessionId: session.id,
    kind: key.kind === "reset" ? "resetUsed" : "keyUsed", deviceKind: device.kind, at: now,
  });
  return {session, queued: session.queued};
}

export async function signInWithPin(
  tx: FamilyTransaction, familyId: string, personId: string, pin: string, pepper: string,
  device: Device, now: Date, opening?: KeyOpening,
) {
  if (!/^[0-9]{4}$/.test(pin) || !await lockFamily(tx, familyId)) return {error: "invalidPin"} as const;
  const person = await activePerson(tx, familyId, personId);
  const row = person && !person.helperId ? await credential(tx, familyId, person.id) : null;
  if (!row) return {error: "invalidPin"} as const;
  if (person?.needsNewKey || !row.pinHash) return {error: "needsNewKey"} as const;
  if (row.lockedUntil && row.lockedUntil > now) return {error: "pinLocked"} as const;
  const trusted = await isTrustedDevice(tx, familyId, personId, device.hash, now);
  if (row.newDevicesLocked && !trusted) return {error: "newDevicesLocked"} as const;
  if (device.network && !await throttle(tx, familyId, `pin:${device.network}`, 60, 15 * 60_000, now)) {
    return {error: "tryLater"} as const;
  }
  if (!await verifyPin(pepper, pin, row.pinHash)) {
    const result = failedAttempt(row, now);
    await tx.update(pinCredentials).set(result).where(credentialFor(familyId, personId));
    if (!row.newDevicesLocked && result.newDevicesLocked) {
      await tx.insert(authEvents).values({familyId, personId, kind: "newDevicesLocked", deviceKind: device.kind, at: now});
      return {error: "newDevicesLocked"} as const;
    }
    if (result.lockedUntil) {
      await tx.insert(authEvents).values({familyId, personId, kind: "pinLocked", deviceKind: device.kind, at: now});
      return {error: "pinLocked"} as const;
    }
    return {error: "invalidPin"} as const;
  }
  try {
    const session = await signInDevice(tx, familyId, personId, device, now, null, false, opening ? {...opening, pepper} : undefined);
    if (trusted) await clearAttempts(tx, familyId, personId);
    return {session, queued: session.queued};
  } catch (error) {
    if (error instanceof InvalidKeyOpening) return {error: "unavailable"} as const;
    throw error;
  }
}

/**
 * Shared boundary for forgot-PIN and sign-in help. Invited members may need help before they have credentials.
 * Require another eligible organizer so the caller can truthfully confirm that someone was notified.
 */
export async function requestPinReset(
  tx: FamilyTransaction, familyId: string, personId: string, device: Pick<Device, "kind">, now: Date,
) {
  if (!await lockFamily(tx, familyId)) return {error: "unavailable"} as const;
  const person = await activePerson(tx, familyId, personId);
  if (!person || person.helperId) return {error: "unavailable"} as const;
  const contacts = await organizerContacts(tx, familyId);
  if (!contacts.some((contact) => contact.personId !== personId)) {
    return {error: person.role === "organizer" || person.role === "co_organizer" ? "organizerRecovery" : "unavailable"} as const;
  }
  const [recent] = await tx.select({total: count()}).from(pinResetRequests).where(and(
    eq(pinResetRequests.familyId, familyId), eq(pinResetRequests.personId, personId),
    gt(pinResetRequests.requestedAt, new Date(now.getTime() - day)),
  ));
  if (recent.total >= 3) return {error: "tryLater"} as const;
  await tx.insert(pinResetRequests).values({familyId, personId, deviceKind: device.kind, requestedAt: now});
  return {success: "resetRequested"} as const;
}

async function answerResetRequests(tx: FamilyTransaction, familyId: string, personId: string, now: Date) {
  await tx.update(pinResetRequests).set({answeredAt: now}).where(and(
    eq(pinResetRequests.familyId, familyId), eq(pinResetRequests.personId, personId), isNull(pinResetRequests.answeredAt),
  ));
}
