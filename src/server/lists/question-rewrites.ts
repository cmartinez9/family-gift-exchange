import "server-only";
import {randomUUID} from "node:crypto";
import {and, asc, eq, isNull, sql} from "drizzle-orm";
import {lockFamily} from "../auth/access";
import {getDatabase, withFamily} from "../db/client";
import {listQuestions} from "../db/schema";
import type {ListViewer} from "./access";
import {deliverPendingPushForFamily} from "../messages/delivery";
import {
  askableOwner, draftLifetime, ideaFor, open, ownQuestion, QuestionError, questionScope, seal, storeAnswer, typedText,
  type Draft,
} from "./questions";
import {rewrite, TranslationUnavailable, type Bilingual, type QuestionLanguage, type Translator} from "./translate";

/**
 * The parts of list questions that rewrite words into English and Spanish on this server (translate.ts): the
 * check before a question posts, answers, and the retry for answers that could not be rewritten when sent.
 * Only the routes that use these carry the translation model.
 */

export type CheckedQuestion = {
  /** How everyone will read it, in the asker's own language. Never the typed words. */
  text: string;
  /** The checked rewrite, sealed, to post as shown. */
  draft: string;
};

/**
 * The check step: rewrites the question into English and Spanish on this server and shows the asker how it will
 * read. Nothing is stored. When it cannot be rewritten, nothing posts and the asker keeps their words.
 */
export async function checkListQuestion(
  viewer: ListViewer, ownerId: string, input: string, language: QuestionLanguage, translator?: Translator,
): Promise<CheckedQuestion> {
  const typed = typedText(input);
  const {current, owner} = await withFamily(viewer.familyId, (tx) => askableOwner(tx, viewer, ownerId));
  let text = ideaFor(typed);
  if (!text) {
    try {
      text = await rewrite(typed, language, "question", {translator});
    } catch (error) {
      if (error instanceof TranslationUnavailable) throw new QuestionError("untranslatable");
      throw error;
    }
  }
  const draft: Draft = {
    familyId: viewer.familyId, sessionId: current.sessionId, actingAs: current.actingAs, ownerId: owner.id,
    text, expires: Date.now() + draftLifetime,
  };
  const id = randomUUID();
  return {text: text[language], draft: `${id}.${seal("draft", viewer.familyId, id, JSON.stringify(draft)).toString("base64url")}`};
}

/**
 * The owner answers, or changes an answer, in their own language. It is rewritten into both languages before
 * anyone else sees it. If that cannot happen now, the typed answer waits sealed and a later retry rewrites it;
 * until then everyone else keeps seeing the question as waiting (or the answer it had).
 */
export async function answerListQuestion(
  viewer: ListViewer, questionId: string, input: string, language: QuestionLanguage, translator?: Translator,
): Promise<{pending: boolean}> {
  const typed = typedText(input);
  const {row: initial} = await withFamily(viewer.familyId, (tx) => ownQuestion(tx, viewer, questionId));
  let answer: Bilingual | null = null;
  try {
    answer = await rewrite(typed, language, "answer", {translator});
  } catch (error) {
    if (!(error instanceof TranslationUnavailable)) throw error;
  }
  return withFamily(viewer.familyId, async (tx) => {
    const {row} = await ownQuestion(tx, viewer, questionId);
    const pendingUnchanged = row.answerPending === null ? initial.answerPending === null
      : initial.answerPending !== null && row.answerPending.equals(initial.answerPending);
    if (row.answerEn !== initial.answerEn || row.answerEs !== initial.answerEs
      || row.answerState !== initial.answerState || !pendingUnchanged) throw new QuestionError("answered");
    if (answer) {
      await storeAnswer(tx, row, answer);
      return {pending: false};
    }
    await tx.update(listQuestions).set({
      answerPending: seal("pending-answer", row.familyId, row.id, JSON.stringify({text: typed, language})),
      answerState: "translating",
    }).where(questionScope(row.familyId, row.id));
    return {pending: true};
  });
}

/**
 * Rewrites answers that could not be translated when they were sent. Run by the daily job, and after a
 * board is shown, so a waiting answer appears as soon as the model is back.
 */
export async function retryWaitingAnswers(familyId: string, translator?: Translator) {
  let cursor: {createdAt: string; id: string} | undefined;
  const batchSize = 20;
  let done = 0;
  while (true) {
    const waiting = await withFamily(familyId, (tx) => tx.select({
      id: listQuestions.id, pending: listQuestions.answerPending, createdAt: sql<string>`${listQuestions.createdAt}::text`,
    }).from(listQuestions).where(and(
      eq(listQuestions.familyId, familyId), eq(listQuestions.answerState, "translating"), isNull(listQuestions.removedAt),
      cursor ? sql`(${listQuestions.createdAt}, ${listQuestions.id}) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)` : undefined,
    )).orderBy(asc(listQuestions.createdAt), asc(listQuestions.id)).limit(batchSize));
    for (const {id, pending} of waiting) {
      if (!pending) continue;
      let typed: {text: string; language: QuestionLanguage};
      try {
        typed = JSON.parse(open("pending-answer", familyId, id, pending)) as typeof typed;
      } catch {
        continue;
      }
      let answer: Bilingual;
      try {
        answer = await rewrite(typed.text, typed.language, "answer", {translator});
      } catch (error) {
        if (error instanceof TranslationUnavailable) continue;
        throw error;
      }
      const stored = await withFamily(familyId, async (tx) => {
        if (!await lockFamily(tx, familyId)) return false;
        const [row] = await tx.select().from(listQuestions).where(questionScope(familyId, id)).for("update");
        // an answer changed again since is retried on its own next time
        if (!row || row.removedAt || row.answerState !== "translating" || !row.answerPending?.equals(pending)) return false;
        await storeAnswer(tx, row, answer);
        return true;
      });
      if (stored) done++;
    }
    if (waiting.length < batchSize) return done;
    cursor = waiting.at(-1);
  }
}

/** The daily job: every family with an answer still waiting for its rewrite. */
export async function retryAllWaitingAnswers(translator?: Translator) {
  const families = await getDatabase().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE fge_app`);
    return tx.execute<{family_id: string}>(sql`select family_id from public.fge_question_work()`);
  });
  for (const {family_id: familyId} of families.rows) {
    await retryWaitingAnswers(familyId, translator);
    await deliverPendingPushForFamily(familyId);
  }
}
