import "server-only";
import {and, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, notExists, or, sql} from "drizzle-orm";
import type {Viewer} from "../auth";
import {isManager} from "../auth/access";
import {pinCredentials} from "../auth/schema";
import {getDatabase, withFamily} from "../db/client";
import type {FamilyTransaction} from "../db/database";
import {exchanges, items, participants, people, sizes} from "../db/schema";
import {missingSizes} from "../lists/validation";
import {todayInExchangeCalendar} from "./calendar";
import {needsNudge, nudgeTemplate, type NudgeNeeds, type NudgeTemplate} from "./nudge-needs";
import {schedulePushDelivery} from "./delivery";
import {enqueueMessages, type Message} from "./queue";
import {listNudges} from "./schema";

export type NudgeResult = "sent" | "already" | "unavailable" | "forbidden";

type NudgeViewer = Pick<Viewer, "familyId" | "personId" | "actingAs" | "sessionId" | "isOrganizer">;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every list or sizes nudge for a person on one exchange day shares this key, so the outbox keeps only the first. */
export function nudgeKey(exchangeId: string, day: string) {
  return `list-nudge:${exchangeId}:${day}`;
}

/** The reminder to open your person has its own daily key, so a same-day list or sizes nudge never swallows it. */
export function personNudgeKey(exchangeId: string, day: string) {
  return `person-nudge:${exchangeId}:${day}`;
}

async function nudgeTarget(tx: FamilyTransaction, familyId: string, exchangeId: string, personId: string, kind: "organizer" | "viewed") {
  const [target] = await tx.select({language: people.language, helperId: people.helperId})
    .from(participants)
    .innerJoin(exchanges, and(eq(exchanges.familyId, participants.familyId), eq(exchanges.id, participants.exchangeId)))
    .innerJoin(people, and(eq(people.familyId, participants.familyId), eq(people.id, participants.personId)))
    .leftJoin(pinCredentials, and(eq(pinCredentials.familyId, people.familyId), eq(pinCredentials.personId, people.id)))
    .where(and(
      eq(participants.familyId, familyId),
      eq(participants.exchangeId, exchangeId),
      eq(participants.personId, personId),
      eq(participants.status, "in"),
      ne(exchanges.status, "closed"),
      isNull(people.removedAt),
      // an organizer may also ask for sizes, so only a giver's visit needs the list to be empty
      kind === "viewed" ? notExists(tx.select({id: items.id}).from(items).where(and(
        eq(items.familyId, familyId), eq(items.ownerId, personId), isNull(items.archivedAt),
      ))) : undefined,
      kind === "viewed" ? or(isNotNull(pinCredentials.personId), isNotNull(people.helperId)) : undefined,
    ));
  return target;
}

/** For each person: whether their list is empty and which main sizes they have not given. */
async function needsOf(tx: FamilyTransaction, familyId: string, personIds: string[]) {
  const needs = new Map<string, NudgeNeeds>();
  if (personIds.length === 0) return needs;
  const owners = await tx.select({id: people.id, noClothes: people.noClothes}).from(people)
    .where(and(eq(people.familyId, familyId), inArray(people.id, personIds)));
  const listed = await tx.selectDistinct({id: items.ownerId}).from(items)
    .where(and(eq(items.familyId, familyId), inArray(items.ownerId, personIds), isNull(items.archivedAt)));
  const given = await tx.select({id: sizes.personId, kind: sizes.kind}).from(sizes)
    .where(and(eq(sizes.familyId, familyId), inArray(sizes.personId, personIds)));
  const withItems = new Set(listed.map(({id}) => id));
  for (const {id, noClothes} of owners) {
    const answered = new Set(given.filter((row) => row.id === id).map(({kind}) => kind));
    needs.set(id, {list: !withItems.has(id), sizes: missingSizes(noClothes, answered)});
  }
  return needs;
}

function nudgeMessage(familyId: string, exchangeId: string, personId: string, language: Message["language"], day: string,
  template: NudgeTemplate): Message {
  return {familyId, personId, language, template, dedupeKey: nudgeKey(exchangeId, day)};
}

/**
 * An organizer, as themselves, nudges one person whose list is empty or whose main sizes are missing.
 * The notice says which of the two is missing. Once per person per exchange day.
 */
export async function nudgeList(viewer: NudgeViewer, exchangeId: unknown, personId: unknown, now = new Date()): Promise<NudgeResult> {
  if (typeof exchangeId !== "string" || !uuid.test(exchangeId) || typeof personId !== "string" || !uuid.test(personId)) {
    return "unavailable";
  }
  const {familyId} = viewer;
  const day = todayInExchangeCalendar(now);
  const result = await withFamily(familyId, async (tx): Promise<NudgeResult> => {
    if (!await isManager(tx, viewer)) return "forbidden";
    if (personId === viewer.personId) return "unavailable";
    const target = await nudgeTarget(tx, familyId, exchangeId, personId, "organizer");
    if (!target) return "unavailable";
    const needs = (await needsOf(tx, familyId, [personId])).get(personId);
    if (!needsNudge(needs)) return "unavailable";
    await tx.delete(listNudges).where(and(
      eq(listNudges.familyId, familyId), eq(listNudges.kind, "organizer"), lt(listNudges.day, day),
    ));
    const added = await tx.insert(listNudges)
      .values({familyId, exchangeId, personId, kind: "organizer", day})
      .onConflictDoNothing()
      .returning({personId: listNudges.personId});
    if (added.length === 0) return "already";
    await enqueueMessages(tx, [nudgeMessage(familyId, exchangeId, personId, target.language, day, nudgeTemplate(needs))]);
    return "sent";
  });
  if (result === "sent") schedulePushDelivery(familyId);
  return result;
}

/**
 * Keep opening state private: valid organizer calls return "sent" even for empty batches. A same-day
 * repeat, by any organizer, returns "already" whoever has opened, so it says nothing about anyone.
 * Never return target identities or counts, or reuse them in per-person controls.
 * See tests/integration/nudges.test.ts for organizer-response privacy regressions.
 */
export async function nudgeUnopened(viewer: NudgeViewer, exchangeId: unknown, now = new Date()): Promise<NudgeResult> {
  if (typeof exchangeId !== "string" || !uuid.test(exchangeId)) return "unavailable";
  const {familyId} = viewer;
  const day = todayInExchangeCalendar(now);
  const result = await withFamily(familyId, async (tx): Promise<NudgeResult> => {
    if (!await isManager(tx, viewer)) return "forbidden";
    const scope = and(eq(exchanges.familyId, familyId), eq(exchanges.id, exchangeId));
    const [exchange] = await tx.select({version: exchanges.drawVersion, nudgedOn: exchanges.personNudgedOn}).from(exchanges)
      .where(and(scope, gt(exchanges.drawVersion, 0), ne(exchanges.status, "closed"))).for("update");
    if (!exchange) return "unavailable";
    if (exchange.nudgedOn && exchange.nudgedOn >= day) return "already";
    await tx.update(exchanges).set({personNudgedOn: day}).where(scope);
    const targets = await tx.select({personId: people.id, language: people.language}).from(participants)
      .innerJoin(people, and(eq(people.familyId, participants.familyId), eq(people.id, participants.personId)))
      .where(and(
        eq(participants.familyId, familyId), eq(participants.exchangeId, exchangeId), eq(participants.status, "in"),
        isNull(people.removedAt), or(isNull(participants.seenVersion), ne(participants.seenVersion, exchange.version)),
      ));
    await enqueueMessages(tx, targets.map(({personId, language}) => ({
      familyId, personId, language, template: "person-nudge", dedupeKey: personNudgeKey(exchangeId, day),
    })));
    return "sent";
  });
  if (result === "sent") schedulePushDelivery(familyId);
  return result;
}

/**
 * Who's in: for each person taking part, whether their list is empty and which main sizes are missing.
 * Organizers only. It says nothing about the size values, pairings or claims.
 */
export async function organizerNudgeNeeds(viewer: NudgeViewer, exchangeId: string): Promise<Map<string, NudgeNeeds>> {
  if (!uuid.test(exchangeId)) return new Map();
  return withFamily(viewer.familyId, async (tx) => {
    if (!await isManager(tx, viewer)) return new Map();
    const taking = await tx.select({personId: participants.personId}).from(participants)
      .innerJoin(people, and(eq(people.familyId, participants.familyId), eq(people.id, participants.personId)))
      .where(and(
        eq(participants.familyId, viewer.familyId), eq(participants.exchangeId, exchangeId),
        eq(participants.status, "in"), isNull(people.removedAt),
      ));
    return needsOf(tx, viewer.familyId, taking.map(({personId}) => personId));
  });
}

/** Only explicit per-person organizer requests may affect row state; private reminder targets and visits would expose opening activity. */
export async function nudgedToday(viewer: NudgeViewer, exchangeId: string, now = new Date()) {
  if (!uuid.test(exchangeId)) return [];
  return withFamily(viewer.familyId, async (tx) => {
    if (!await isManager(tx, viewer)) return [];
    const rows = await tx.select({personId: listNudges.personId}).from(listNudges).where(and(
      eq(listNudges.familyId, viewer.familyId), eq(listNudges.exchangeId, exchangeId),
      eq(listNudges.kind, "organizer"), eq(listNudges.day, todayInExchangeCalendar(now)),
    ));
    return rows.map(({personId}) => personId);
  });
}

/**
 * Someone opened their person and found an empty list. Call only after the draw module revealed
 * `personId` to this viewer. Records nothing about who looked: the daily job sends the nudge.
 * True when an eligible request is recorded; delivery rechecks eligibility and shares the daily limit.
 */
export async function noteEmptyListViewed(viewer: NudgeViewer, exchangeId: string, personId: string, now = new Date()) {
  if (!uuid.test(exchangeId) || !uuid.test(personId)) return false;
  if (personId === viewer.personId || personId === viewer.actingAs) return false;
  const {familyId} = viewer;
  return withFamily(familyId, async (tx) => {
    const target = await nudgeTarget(tx, familyId, exchangeId, personId, "viewed");
    // a helper looking for someone they also look after would only be nudging their own phone
    if (!target || target.helperId === viewer.personId) return false;
    await tx.insert(listNudges)
      .values({familyId, exchangeId, personId, kind: "viewed", day: todayInExchangeCalendar(now)})
      .onConflictDoNothing();
    return true;
  });
}

/** The daily job: turn empty-list visits into nudges, still at most one a day per person. They also ask for missing sizes. */
export async function queueViewedNudges(now = new Date()) {
  const day = todayInExchangeCalendar(now);
  // The discovery function returns only family IDs with waiting nudges. Their rows are read and
  // written as fge_app in the corresponding family scope.
  const families = await getDatabase().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE fge_app`);
    return tx.execute<{family_id: string}>(sql`select family_id from public.fge_nudge_work()`);
  });

  for (const {family_id: familyId} of families.rows) {
    await withFamily(familyId, async (tx) => {
      // only visits up to the job's own day, so a run with an earlier clock leaves later visits waiting
      const viewed = await tx.delete(listNudges)
        .where(and(eq(listNudges.familyId, familyId), eq(listNudges.kind, "viewed"), lte(listNudges.day, day)))
        .returning({exchangeId: listNudges.exchangeId, personId: listNudges.personId});
      await tx.delete(listNudges).where(and(
        eq(listNudges.familyId, familyId), eq(listNudges.kind, "organizer"), lt(listNudges.day, day),
      ));
      const waiting = new Map(viewed.map((row) => [`${row.exchangeId}:${row.personId}`, row]));
      const messages: Message[] = [];
      const needs = await needsOf(tx, familyId, [...new Set(viewed.map(({personId}) => personId))]);
      for (const {exchangeId, personId} of waiting.values()) {
        const target = await nudgeTarget(tx, familyId, exchangeId, personId, "viewed");
        const need = needs.get(personId);
        // the same notice an organizer's nudge would send today, so neither can be told from the other
        if (target && need) messages.push(nudgeMessage(familyId, exchangeId, personId, target.language, day, nudgeTemplate(need)));
      }
      await enqueueMessages(tx, messages);
    });
  }
}
