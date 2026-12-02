import "server-only";
import {send} from "@vercel/queue";
import {randomInt} from "node:crypto";
import {and, eq, inArray, isNull} from "drizzle-orm";
import {organizerContacts} from "../auth/account";
import {withFamily} from "../db/client";
import type {FamilyTransaction} from "../db/database";
import {participants, people} from "../db/schema";
import {schedulePushDelivery} from "./delivery";
import {enqueueMessages, type Message} from "./queue";

type ExchangeEvent = {familyId: string; exchangeId: string};
type PlansChangedEvent = ExchangeEvent & {personIds: readonly string[]};
type PersonEvent = {familyId: string; personId: string};

async function record(
  familyId: string,
  tx: FamilyTransaction | undefined,
  action: (tx: FamilyTransaction) => Promise<void>,
) {
  if (tx) await action(tx);
  else await withFamily(familyId, action);
  schedulePushDelivery(familyId);
}

export async function exchangeRecipients(tx: FamilyTransaction, event: ExchangeEvent, status: "in" | "out" = "in") {
  return tx.select({personId: people.id, language: people.language})
    .from(participants)
    .innerJoin(people, and(eq(people.familyId, participants.familyId), eq(people.id, participants.personId)))
    .where(and(
      eq(participants.familyId, event.familyId),
      eq(participants.exchangeId, event.exchangeId),
      eq(participants.status, status),
      isNull(people.removedAt),
    ));
}

function notifyExchange(
  event: ExchangeEvent,
  template: "names-drawn" | "budget-changed" | "plans-changed" | "draw-redrawn" | "exchange-details-changed" | "participation-cancelled",
  tx?: FamilyTransaction,
  personIds?: readonly string[],
) {
  return record(event.familyId, tx, async (transaction) => {
    const recipients = await exchangeRecipients(transaction, event, template === "participation-cancelled" ? "out" : "in");
    const optedIn = personIds ? recipients.filter((recipient) => personIds.includes(recipient.personId)) : recipients;
    await enqueueMessages(transaction, optedIn.map((recipient): Message => ({
      ...recipient, familyId: event.familyId, template,
    })));
  });
}

export const drawEvents = {
  namesDrawn: (event: ExchangeEvent & {personIds?: readonly string[]}, tx?: FamilyTransaction) =>
    notifyExchange(event, "names-drawn", tx, event.personIds),
  plansChanged: (event: PlansChangedEvent, tx?: FamilyTransaction) =>
    notifyExchange(event, "plans-changed", tx, event.personIds),
  redrawn: (event: PlansChangedEvent, tx?: FamilyTransaction) =>
    notifyExchange(event, "draw-redrawn", tx, event.personIds),
  detailsChanged: (event: PlansChangedEvent, tx?: FamilyTransaction) =>
    notifyExchange(event, "exchange-details-changed", tx, event.personIds),
  participationCancelled: (event: PlansChangedEvent, tx?: FamilyTransaction) =>
    notifyExchange(event, "participation-cancelled", tx, event.personIds),
  exchangeClosed: (event: PlansChangedEvent, tx?: FamilyTransaction) =>
    record(event.familyId, tx, async (transaction) => {
      const recipients = await transaction.select({personId: people.id, language: people.language}).from(people)
        .where(and(
          eq(people.familyId, event.familyId), inArray(people.id, [...event.personIds]), isNull(people.removedAt),
        ));
      await enqueueMessages(transaction, recipients.map((recipient): Message => ({
        ...recipient, familyId: event.familyId, template: "exchange-closed",
      })));
    }),
  /** The notice names neither the asker nor the question. */
  questionAsked: (event: PersonEvent, tx: FamilyTransaction) => notifyPerson(event, "question-asked", tx),
  questionAnswered: (event: PersonEvent, tx: FamilyTransaction) => notifyPerson(event, "question-answered", tx),
};

type PersonTemplate = "claimed-item-changed" | "question-asked" | "question-answered" | "list-question-asked" | "list-question-answered";

async function notifyPerson(event: PersonEvent, template: PersonTemplate, tx: FamilyTransaction, deliverAfter?: Date) {
  const recipients = await tx.select({personId: people.id, language: people.language}).from(people)
    .where(and(eq(people.familyId, event.familyId), eq(people.id, event.personId), isNull(people.removedAt)));
  await enqueueMessages(tx, recipients.map((recipient): Message => ({
    ...recipient, familyId: event.familyId, template, deliverAfter,
  })));
  if (deliverAfter) {
    if (recipients.length && process.env.VERCEL) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          send("list-question-notices", {familyId: event.familyId}, {
            delaySeconds: Math.max(0, Math.ceil((deliverAfter.getTime() - Date.now()) / 1000)),
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Question notice queue publish timed out")), 3000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
  } else schedulePushDelivery(event.familyId);
}

/** A random 5–15 minute hold before a notice is due, so its timing obscures who was using the app. */
export function questionNoticeDelay() {
  return randomInt(5, 16) * 60_000;
}

/** Questions on lists. Neither notice names anyone or quotes the question. */
export const questionEvents = {
  /** Once due, the in-app notice shows and a delayed Vercel Queue callback delivers the phone notice, normally within a minute. */
  asked: (event: PersonEvent, tx: FamilyTransaction, delay = questionNoticeDelay()) =>
    notifyPerson(event, "list-question-asked", tx, new Date(Date.now() + delay)),
  /** To the asker, once the answer can be read in both languages. */
  answered: (event: PersonEvent, tx: FamilyTransaction) => notifyPerson(event, "list-question-answered", tx),
};

export const listEvents = {
  budgetChanged: (event: ExchangeEvent, tx?: FamilyTransaction) => notifyExchange(event, "budget-changed", tx),
  claimedItemChanged: (event: PersonEvent, tx: FamilyTransaction) => notifyPerson(event, "claimed-item-changed", tx),
};

/** Call from sign-in after recording an accepted reset request. */
export function requestPinReset(event: PersonEvent, tx?: FamilyTransaction) {
  return record(event.familyId, tx, async (transaction) => {
    const [requester] = await transaction.select({name: people.displayName}).from(people)
      .where(and(
        eq(people.familyId, event.familyId), eq(people.id, event.personId),
        isNull(people.removedAt), isNull(people.helperId),
      ));
    if (!requester) return;

    const organizers = (await organizerContacts(transaction, event.familyId)).filter(({personId}) => personId !== event.personId);
    await enqueueMessages(transaction, organizers.map((organizer): Message => ({
      ...organizer,
      familyId: event.familyId,
      template: "pin-reset-request",
      requesterName: requester.name,
    })));
  });
}
