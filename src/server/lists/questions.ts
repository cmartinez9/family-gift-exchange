import "server-only";
import {createCipheriv, createDecipheriv, randomBytes} from "node:crypto";
import {and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, isNull, sql} from "drizzle-orm";
import en from "../../../messages/en.json";
import es from "../../../messages/es.json";
import {encryptionKey} from "../draw";
import {withFamily} from "../db/client";
import type {FamilyTransaction} from "../db/database";
import {listQuestions, people} from "../db/schema";
import {exchangeTimeZone} from "../messages/calendar";
import {questionEvents} from "../messages/events";
import {isListId, ListError, requireListActor, requireListPerson, type ListViewer} from "./access";
import type {Bilingual, QuestionLanguage} from "./translate";

export type {QuestionLanguage} from "./translate";

/** How many questions one profile may post in a day, across every list. */
export const dailyQuestionLimit = 10;
/** How long a checked question may wait to be posted as shown. */
export const draftLifetime = 15 * 60 * 1000;

export class QuestionError extends Error {
  constructor(readonly code: "not-found" | "forbidden" | "own-list" | "invalid" | "limit" | "untranslatable" | "answered" | "conflict" | "expired") {
    super(code);
  }
}

/*
 * Asking, answering and checking rewrite words with the translation model, so they live in question-rewrites.ts:
 * only the functions that translate carry the model. This module never loads it.
 */

/* ---------- sealing: the asker, a waiting answer and a checked draft never leave the server in the clear ---------- */

type SealPurpose = "asker" | "pending-answer" | "draft";

function aad(purpose: SealPurpose, familyId: string, id: string) {
  return Buffer.from(JSON.stringify(["fge-v2", `list-question-${purpose}`, familyId, id]));
}

export function seal(purpose: SealPurpose, familyId: string, id: string, text: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(aad(purpose, familyId, id));
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

export function open(purpose: SealPurpose, familyId: string, id: string, sealed: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), sealed.subarray(0, 12), {authTagLength: 16});
  decipher.setAAD(aad(purpose, familyId, id));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("utf8");
}

function askedBy(row: {familyId: string; id: string; askerSealed: Buffer}, personId: string) {
  try {
    return open("asker", row.familyId, row.id, row.askerSealed) === personId.toLowerCase();
  } catch {
    return false;
  }
}

/* ---------- question ideas: always both languages, without the model ---------- */

const ideas = {en: en.draw.person.suggestionText, es: es.draw.person.suggestionText};
type Idea = keyof typeof ideas.en;
const ideaKeys = Object.keys(ideas.en) as Idea[];

/** A question idea typed or tapped unchanged, in either language, posts as that idea in both. */
export function ideaFor(text: string): Bilingual | null {
  const typed = text.trim().toLowerCase();
  const key = ideaKeys.find((idea) => ideas.en[idea].toLowerCase() === typed || ideas.es[idea].toLowerCase() === typed);
  return key ? {en: ideas.en[key], es: ideas.es[key]} : null;
}

export function typedText(value: string) {
  const text = value.trim();
  if (!text || text.length > 500 || text.includes("\u0000")) throw new QuestionError("invalid");
  return text;
}

/* ---------- who may do what ---------- */

export async function actor(tx: FamilyTransaction, viewer: ListViewer) {
  const current = await requireListActor(tx, viewer);
  // a borrowed phone's guest never reaches questions, theirs or anyone else's
  if (current.borrowed || viewer.borrowed) throw new QuestionError("forbidden");
  return current;
}

/**
 * Lists this person can edit, and so never asks on: their own, the one they act as, and those they help.
 * They answer there instead.
 */
export function canEditList(current: {personId: string; actingAs: string}, owner: {id: string; helperId: string | null}) {
  return owner.id === current.actingAs || owner.id === current.personId || owner.helperId === current.personId;
}

/** Anyone may ask on anyone else's list, as the profile they act as; never on a list they can edit. */
export async function askableOwner(tx: FamilyTransaction, viewer: ListViewer, ownerId: string) {
  const current = await actor(tx, viewer);
  if (!isListId(ownerId)) throw new QuestionError("not-found");
  const owner = await requireListPerson(tx, viewer.familyId, ownerId.toLowerCase()).catch((error: unknown) => {
    throw error instanceof ListError ? new QuestionError("not-found") : error;
  });
  if (canEditList(current, owner)) throw new QuestionError("own-list");
  return {current, owner};
}

export function questionScope(familyId: string, id: string) {
  if (!isListId(id)) throw new QuestionError("not-found");
  return and(eq(listQuestions.familyId, familyId), eq(listQuestions.id, id.toLowerCase()));
}

const visible = (familyId: string) => and(eq(listQuestions.familyId, familyId), isNull(listQuestions.removedAt), isNull(people.removedAt));

const todayStart = () => sql`(date_trunc('day', now() AT TIME ZONE ${exchangeTimeZone}::text) AT TIME ZONE ${exchangeTimeZone}::text)`;

/* ---------- asking ---------- */

export type Draft = {familyId: string; sessionId: string; actingAs: string; ownerId: string; text: Bilingual; expires: number};

/** Posts the checked question exactly as it was shown, and tells the owner later, without saying who asked. */
export async function postListQuestion(viewer: ListViewer, ownerId: string, ticket: string) {
  const [draftId, body, extra] = ticket.split(".");
  if (!draftId || !body || extra !== undefined || !isListId(draftId) || body.length > 8000) throw new QuestionError("expired");
  let draft: Draft;
  try {
    draft = JSON.parse(open("draft", viewer.familyId, draftId, Buffer.from(body, "base64url"))) as Draft;
  } catch {
    throw new QuestionError("expired");
  }
  return withFamily(viewer.familyId, async (tx) => {
    const {current, owner} = await askableOwner(tx, viewer, ownerId);
    if (draft.familyId !== viewer.familyId || draft.sessionId !== current.sessionId || draft.actingAs !== current.actingAs
      || draft.ownerId !== owner.id) throw new QuestionError("expired");
    const id = draftId.toLowerCase();
    const [existing] = await tx.select({id: listQuestions.id}).from(listQuestions).where(questionScope(viewer.familyId, id));
    if (existing) return {id, ownerName: owner.displayName};
    if (draft.expires <= Date.now()) throw new QuestionError("expired");
    const today = await tx.select({id: listQuestions.id, familyId: listQuestions.familyId, askerSealed: listQuestions.askerSealed})
      .from(listQuestions).where(and(eq(listQuestions.familyId, viewer.familyId), gte(listQuestions.createdAt, todayStart())));
    if (today.filter((row) => askedBy(row, current.actingAs)).length >= dailyQuestionLimit) throw new QuestionError("limit");
    const [inserted] = await tx.insert(listQuestions).values({
      familyId: viewer.familyId, id, ownerId: owner.id,
      askerSealed: seal("asker", viewer.familyId, id, current.actingAs.toLowerCase()),
      textEn: draft.text.en, textEs: draft.text.es,
    }).onConflictDoNothing({target: [listQuestions.familyId, listQuestions.id]}).returning({id: listQuestions.id});
    if (inserted) await questionEvents.asked({familyId: viewer.familyId, personId: owner.id}, tx);
    return {id, ownerName: owner.displayName};
  });
}

// A pending translation already represents a submitted answer, even while answerEn is null.
function canTakeBackQuestion(row: Pick<typeof listQuestions.$inferSelect, "answerEn" | "answerState">) {
  return row.answerEn === null && row.answerState === "none";
}

export async function takeBackListQuestion(viewer: ListViewer, questionId: string) {
  await withFamily(viewer.familyId, async (tx) => {
    const current = await actor(tx, viewer);
    const scope = questionScope(viewer.familyId, questionId);
    const [row] = await tx.select().from(listQuestions).where(scope).for("update");
    if (!row || row.removedAt || !askedBy(row, current.actingAs)) throw new QuestionError("not-found");
    if (!canTakeBackQuestion(row)) throw new QuestionError("answered");
    await tx.delete(listQuestions).where(scope);
  });
}

/* ---------- answering ---------- */

export async function ownQuestion(tx: FamilyTransaction, viewer: ListViewer, questionId: string, removed = false) {
  const current = await actor(tx, viewer);
  const [row] = await tx.select({...getTableColumns(listQuestions), xmin: sql<string>`${listQuestions}.xmin::text`})
    .from(listQuestions).where(questionScope(viewer.familyId, questionId)).for("update");
  if (!row || row.ownerId !== current.actingAs || Boolean(row.removedAt) !== removed) throw new QuestionError("not-found");
  return {current, row};
}

export async function storeAnswer(tx: FamilyTransaction, row: typeof listQuestions.$inferSelect, answer: Bilingual) {
  const first = row.answerEn === null;
  await tx.update(listQuestions).set({
    answerEn: answer.en, answerEs: answer.es, answerPending: null, answerState: "ready",
    answeredAt: first ? sql`now()` : row.answeredAt,
  }).where(questionScope(row.familyId, row.id));
  if (!first || row.removedAt) return;
  // the asker, and only the asker, is told; the notice names nobody
  let asker: string | null = null;
  try {
    asker = open("asker", row.familyId, row.id, row.askerSealed);
  } catch {
    // an asker that cannot be opened is not told; the answer still shows for everyone
  }
  if (asker) await questionEvents.answered({familyId: row.familyId, personId: asker}, tx);
}

/** The owner takes a question off their list; Undo puts it back. */
export async function removeListQuestion(viewer: ListViewer, questionId: string) {
  await withFamily(viewer.familyId, async (tx) => {
    const {row} = await ownQuestion(tx, viewer, questionId);
    await tx.update(listQuestions).set({removedAt: sql`now()`}).where(questionScope(row.familyId, row.id));
  });
}

export async function restoreListQuestion(viewer: ListViewer, questionId: string) {
  await withFamily(viewer.familyId, async (tx) => {
    const {row} = await ownQuestion(tx, viewer, questionId, true);
    await tx.update(listQuestions).set({removedAt: null}).where(questionScope(row.familyId, row.id));
  });
}

/* ---------- what people see ---------- */

export type BoardQuestion = {
  id: string;
  text: string;
  answer: string | null;
  answeredToday: boolean;
  /** Only ever true for the profile that asked it, and only on their own screen. */
  mine: boolean;
};
export type OwnQuestion = {id: string; text: string; answer: string | null; waitingAnswer: boolean; answeredToday: boolean};
export type QuestionBoard = {
  /** Everyone else's lists with questions on them, by name. */
  people: Array<{id: string; name: string; questions: BoardQuestion[]}>;
  /** The questions on the list you act for: waiting first, oldest first, then answered. */
  own: {id: string; name: string; waiting: OwnQuestion[]; answered: OwnQuestion[]};
  /** Whose lists you may ask on. */
  askable: Array<{id: string; name: string}>;
};

function inLanguage(row: {textEn: string; textEs: string}, language: QuestionLanguage) {
  return language === "es" ? row.textEs : row.textEn;
}

function answerIn(row: {answerEn: string | null; answerEs: string | null}, language: QuestionLanguage) {
  return language === "es" ? row.answerEs : row.answerEn;
}

/**
 * Every question in the family, in the reader's language, for the board. The projection never carries the asker:
 * `mine` is worked out here, on the server, for the reader alone.
 */
export async function getQuestionBoard(viewer: ListViewer, language: QuestionLanguage): Promise<QuestionBoard> {
  return withFamily(viewer.familyId, async (tx) => {
    const current = await actor(tx, viewer);
    const members = await tx.select({id: people.id, name: people.displayName, helperId: people.helperId}).from(people)
      .where(and(eq(people.familyId, viewer.familyId), isNull(people.removedAt)))
      .orderBy(asc(people.displayName), asc(people.id));
    const rows = await tx.select({
      id: listQuestions.id, familyId: listQuestions.familyId, ownerId: listQuestions.ownerId, askerSealed: listQuestions.askerSealed,
      textEn: listQuestions.textEn, textEs: listQuestions.textEs, answerEn: listQuestions.answerEn, answerEs: listQuestions.answerEs,
      answerState: listQuestions.answerState,
      answeredToday: sql<boolean>`coalesce(${listQuestions.answeredAt} >= ${todayStart()}, false)`,
    }).from(listQuestions)
      .innerJoin(people, and(eq(people.familyId, listQuestions.familyId), eq(people.id, listQuestions.ownerId)))
      .where(visible(viewer.familyId))
      .orderBy(desc(listQuestions.createdAt), desc(listQuestions.id));
    const me = members.find(({id}) => id === current.actingAs);
    const mine = rows.filter((row) => row.ownerId === current.actingAs);
    const own = (row: (typeof rows)[number]): OwnQuestion => ({
      id: row.id, text: inLanguage(row, language), answer: answerIn(row, language),
      waitingAnswer: row.answerState === "translating", answeredToday: row.answeredToday,
    });
    return {
      people: members.filter(({id}) => id !== current.actingAs).flatMap(({id, name}) => {
        const questions = rows.filter((row) => row.ownerId === id).map((row): BoardQuestion => ({
          id: row.id, text: inLanguage(row, language), answer: answerIn(row, language),
          answeredToday: row.answeredToday && row.answerEn !== null, mine: askedBy(row, current.actingAs),
        }));
        return questions.length ? [{id, name, questions}] : [];
      }),
      own: {
        id: current.actingAs, name: me?.name ?? "",
        waiting: mine.filter((row) => row.answerEn === null).reverse().map(own),
        answered: mine.filter((row) => row.answerEn !== null).map(own),
      },
      askable: members.filter((member) => !canEditList(current, member)).map(({id, name}) => ({id, name})),
    };
  });
}

/** For Family and Home: how many questions each list has, how many were answered today, and how many wait for you. */
export async function questionSummary(viewer: ListViewer) {
  return withFamily(viewer.familyId, async (tx) => {
    const current = await actor(tx, viewer);
    const rows = await tx.select({
      ownerId: listQuestions.ownerId, answered: isNotNull(listQuestions.answerEn),
      answerState: listQuestions.answerState,
      answeredToday: sql<boolean>`coalesce(${listQuestions.answeredAt} >= ${todayStart()}, false)`,
    }).from(listQuestions)
      .innerJoin(people, and(eq(people.familyId, listQuestions.familyId), eq(people.id, listQuestions.ownerId)))
      .where(visible(viewer.familyId));
    const perPerson = new Map<string, number>();
    for (const {ownerId} of rows) perPerson.set(ownerId, (perPerson.get(ownerId) ?? 0) + 1);
    return {
      total: rows.length,
      newAnswers: rows.filter((row) => row.ownerId !== current.actingAs && row.answered && row.answeredToday).length,
      waitingForYou: rows.filter((row) => row.ownerId === current.actingAs && !row.answered && row.answerState === "none").length,
      perPerson,
    };
  }).catch((error: unknown) => {
    if (error instanceof QuestionError) return {total: 0, newAnswers: 0, waitingForYou: 0, perPerson: new Map<string, number>()};
    throw error;
  });
}

/** Unanswered questions on the lists of people this viewer helps, for their rows on Home. */
export async function waitingOnHelpedLists(viewer: ListViewer, helped: readonly string[]) {
  if (!helped.length) return new Map<string, number>();
  return withFamily(viewer.familyId, async (tx) => {
    await actor(tx, viewer);
    const rows = await tx.select({ownerId: listQuestions.ownerId}).from(listQuestions)
      .innerJoin(people, and(eq(people.familyId, listQuestions.familyId), eq(people.id, listQuestions.ownerId)))
      .where(and(visible(viewer.familyId), inArray(listQuestions.ownerId, [...helped]), isNull(listQuestions.answerEn),
        eq(listQuestions.answerState, "none"), eq(people.helperId, viewer.personId)));
    const counts = new Map<string, number>();
    for (const {ownerId} of rows) counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    return counts;
  });
}

export type AskedQuestion = {id: string; ownerName: string; text: string; answer: string | null; canTakeBack: boolean};

/** Questions you asked, for your private page only: opened here and never shown on a shared screen. */
export async function listAskedQuestions(viewer: ListViewer, language: QuestionLanguage): Promise<AskedQuestion[]> {
  return withFamily(viewer.familyId, async (tx) => {
    const current = await actor(tx, viewer);
    const rows = await tx.select({
      id: listQuestions.id, familyId: listQuestions.familyId, askerSealed: listQuestions.askerSealed, ownerName: people.displayName,
      textEn: listQuestions.textEn, textEs: listQuestions.textEs, answerEn: listQuestions.answerEn, answerEs: listQuestions.answerEs,
      answerState: listQuestions.answerState,
    }).from(listQuestions)
      .innerJoin(people, and(eq(people.familyId, listQuestions.familyId), eq(people.id, listQuestions.ownerId)))
      .where(visible(viewer.familyId))
      .orderBy(desc(listQuestions.createdAt), desc(listQuestions.id));
    return rows.filter((row) => askedBy(row, current.actingAs)).map((row) => ({
      id: row.id, ownerName: row.ownerName, text: inLanguage(row, language), answer: answerIn(row, language),
      canTakeBack: canTakeBackQuestion(row),
    }));
  });
}

