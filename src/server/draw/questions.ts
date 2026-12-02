import {randomUUID} from "node:crypto";
import {and, eq, isNull, ne} from "drizzle-orm";
import type {FamilyTransaction} from "../db/database";
import {drawEvents} from "../messages/events";
import {authorizeSubject, DrawError, type DrawViewer} from "./access";
import {questionText, recordId} from "./inputs";
import {ownParticipant} from "./member";
import {questions} from "./schema";
import {encryptionKey, sealText} from "./sealing";
import {questionInLanguage, storedQuestion, type QuestionLanguage} from "./suggestions";
import {
  auditedDraw, authorizeSealedSubject, checkVersion, InvalidSeal, loadExchange, loadRecipient, loadSnapshot,
  requireOpen, type Exchange,
} from "./store";

type QuestionBinding = {
  id: string; familyId: string; exchangeId: string; askerId: string; drawVersion: number;
};

function binding(row: QuestionBinding, field: "question-text" | "question-answer" | "question-recipient") {
  return {
    familyId: row.familyId, exchangeId: row.exchangeId, giverId: row.askerId,
    questionId: row.id, version: row.drawVersion, field,
  };
}

function questionScope(viewer: DrawViewer, exchange: Exchange) {
  return and(eq(questions.familyId, viewer.familyId), eq(questions.exchangeId, exchange.id));
}

async function authorizeQuestions(tx: FamilyTransaction, viewer: DrawViewer, id: string) {
  await authorizeSubject(tx, viewer);
  const exchange = await loadExchange(tx, viewer.familyId, recordId(id));
  requireOpen(exchange);
  const participant = await ownParticipant(tx, viewer, exchange);
  if (!exchange.version || !participant) throw new DrawError("notFound");
  authorizeSealedSubject(await loadSnapshot(tx, viewer.familyId, exchange.id), viewer);
  return {exchange, seen: participant.seenVersion === exchange.version};
}

/**
 * A private question to the person you drew. The app no longer offers it outside practice: new questions go on
 * lists (server/lists/questions.ts). Kept so this season's private questions stay answerable until the close.
 */
export async function askYourPerson(
  viewer: DrawViewer, id: string, expectedVersion: number, input: string, suggestion?: string | null,
) {
  const text = storedQuestion(questionText(input), suggestion);
  return auditedDraw(viewer, async (tx, decrypt) => {
    const {exchange, seen} = await authorizeQuestions(tx, viewer, id);
    checkVersion(exchange, expectedVersion);
    if (!seen) throw new DrawError("revealFirst");
    const recipient = await loadRecipient(tx, viewer, exchange, decrypt, "ask");
    const key = encryptionKey();
    const row = {
      id: randomUUID(), familyId: viewer.familyId, exchangeId: exchange.id,
      askerId: viewer.actingAs, drawVersion: exchange.version,
    };
    await tx.insert(questions).values({
      ...row,
      recipientSealed: sealText(key, binding(row, "question-recipient"), recipient),
      text: sealText(key, binding(row, "question-text"), text).toString("base64"),
    });
    await drawEvents.questionAsked({familyId: viewer.familyId, personId: recipient}, tx);
    return {id: row.id};
  });
}

/**
 * How many of the questions for the viewer's profile are still unanswered, for Home. Zero when they
 * are not taking part in a drawn exchange. It says nothing about who asked.
 */
export async function unansweredQuestionCount(viewer: DrawViewer, id: string) {
  try {
    return await auditedDraw(viewer, async (tx, decrypt) => {
      const {exchange} = await authorizeQuestions(tx, viewer, id);
      const waiting = await tx.select({
        id: questions.id, familyId: questions.familyId, exchangeId: questions.exchangeId,
        askerId: questions.askerId, drawVersion: questions.drawVersion, recipientSealed: questions.recipientSealed,
      }).from(questions).where(and(
        questionScope(viewer, exchange), isNull(questions.answeredAt), ne(questions.askerId, viewer.actingAs),
      ));
      return waiting.filter((row) =>
        decrypt.open("question-inbox", binding(row, "question-recipient"), row.recipientSealed) === viewer.actingAs).length;
    });
  } catch (error) {
    // Home stays available when there is no drawn exchange for them or it needs recovery.
    if (error instanceof DrawError || error instanceof InvalidSeal) return 0;
    throw error;
  }
}

/** Resolve sealed templates before either question projection leaves the draw module. */
export async function listOwnQuestions(viewer: DrawViewer, id: string, language: QuestionLanguage = "en") {
  return auditedDraw(viewer, async (tx, decrypt) => {
    const {exchange} = await authorizeQuestions(tx, viewer, id);
    const outgoing = await tx.select().from(questions).where(and(
      questionScope(viewer, exchange), eq(questions.askerId, viewer.actingAs),
    )).orderBy(questions.createdAt, questions.id);
    const candidates = await tx.select({
      id: questions.id, familyId: questions.familyId, exchangeId: questions.exchangeId,
      askerId: questions.askerId, drawVersion: questions.drawVersion, recipientSealed: questions.recipientSealed,
      text: questions.text, answeredAt: questions.answeredAt,
    }).from(questions).where(questionScope(viewer, exchange)).orderBy(questions.createdAt, questions.id);

    return {
      version: exchange.version,
      outgoing: outgoing.map((row) => ({
        id: row.id,
        text: questionInLanguage(
          decrypt.open("question-outbox", binding(row, "question-text"), Buffer.from(row.text, "base64")), language,
        ),
        answer: row.answer === null ? null : decrypt.open(
          "question-outbox", binding(row, "question-answer"), Buffer.from(row.answer, "base64"),
        ),
      })),
      incoming: candidates.flatMap((row) => {
        if (row.askerId === viewer.actingAs) return [];
        const recipient = decrypt.open("question-inbox", binding(row, "question-recipient"), row.recipientSealed);
        if (recipient !== viewer.actingAs) return [];
        return [{
          id: row.id,
          text: questionInLanguage(
            decrypt.open("question-inbox", binding(row, "question-text"), Buffer.from(row.text, "base64")), language,
          ),
          answered: row.answeredAt !== null,
        }];
      }),
    };
  });
}

export async function answerQuestion(
  viewer: DrawViewer, id: string, questionId: string, expectedVersion: number, input: string,
) {
  const answer = questionText(input);
  return auditedDraw(viewer, async (tx, decrypt) => {
    const {exchange} = await authorizeQuestions(tx, viewer, id);
    checkVersion(exchange, expectedVersion);
    const scope = and(questionScope(viewer, exchange), eq(questions.id, recordId(questionId)));
    const [row] = await tx.select({
      id: questions.id, familyId: questions.familyId, exchangeId: questions.exchangeId,
      askerId: questions.askerId, drawVersion: questions.drawVersion, recipientSealed: questions.recipientSealed,
      answeredAt: questions.answeredAt,
    }).from(questions).where(scope);
    if (!row || decrypt.open("answer", binding(row, "question-recipient"), row.recipientSealed) !== viewer.actingAs) {
      throw new DrawError("notFound");
    }
    if (row.answeredAt) throw new DrawError("alreadyAnswered");
    const sealed = sealText(encryptionKey(), binding(row, "question-answer"), answer).toString("base64");
    const result = await tx.update(questions).set({answer: sealed, answeredAt: new Date()})
      .where(and(scope, isNull(questions.answeredAt)));
    if (!result.rowCount) throw new DrawError("alreadyAnswered");
    await drawEvents.questionAnswered({familyId: row.familyId, personId: row.askerId}, tx);
  });
}
