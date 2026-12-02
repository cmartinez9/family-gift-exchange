import {sql} from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const language = pgEnum("language", ["en", "es"]);
export const personRole = pgEnum("person_role", ["organizer", "co_organizer", "member"]);
export const exchangeStatus = pgEnum("exchange_status", ["setup", "open", "drawn", "locked", "closed"]);
export const participantStatus = pgEnum("participant_status", ["in", "out"]);
export const keepApartReason = pgEnum("keep_apart_reason", ["partner", "custom"]);
export const itemKind = pgEnum("item_kind", ["link", "photo", "note"]);
export const messageChannel = pgEnum("message_channel", ["push"]);
export const messageStatus = pgEnum("message_status", ["captured", "pending", "sent", "failed", "skipped"]);

export const families = pgTable("families", {
  id: uuid("id").defaultRandom().primaryKey(),
  familyId: uuid("family_id").notNull().generatedAlwaysAs(sql`id`),
  name: text("name").notNull(),
  createdBy: uuid("created_by"),
  defaultLanguage: language("default_language").default("en").notNull(),
}, (table) => [
  foreignKey({
    name: "families_created_by_fk",
    columns: [table.id, table.createdBy],
    foreignColumns: [people.familyId, people.id],
  }),
]);

export function familyId() {
  return uuid("family_id").notNull().references((): AnyPgColumn => families.id, {onDelete: "cascade"});
}

export function instant(name: string) {
  return timestamp(name, {withTimezone: true});
}

export const households = pgTable("households", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  name: text("name").notNull(),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
]);

export const people = pgTable("people", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  displayName: text("display_name").notNull(),
  language: language("language").default("en").notNull(),
  helperId: uuid("helper_id"),
  householdId: uuid("household_id"),
  role: personRole("role").default("member").notNull(),
  coOrganizerGrantedAt: instant("co_organizer_granted_at"),
  needsNewKey: boolean("needs_new_key").default(false).notNull(),
  noClothes: boolean("no_clothes").default(false).notNull(),
  removedAt: instant("removed_at"),
  /** "I added it" in the home-screen guide: see `homeScreenDone` in src/components/home-screen/added.ts. */
  homeScreenAddedAt: instant("home_screen_added_at"),
  /** Home's "Finish setting up" card was finished or put away, and does not come back. */
  setupClosedAt: instant("setup_closed_at"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  foreignKey({
    name: "people_helper_fk",
    columns: [table.familyId, table.helperId],
    foreignColumns: [table.familyId, table.id],
  }),
  foreignKey({
    name: "people_household_fk",
    columns: [table.familyId, table.householdId],
    foreignColumns: [households.familyId, households.id],
  }),
]);

export const exchanges = pgTable("exchanges", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  name: text("name").notNull(),
  giftDay: date("gift_day"),
  giftTime: time("gift_time", {precision: 0}),
  place: text("place"),
  budgetAmount: numeric("budget_amount", {precision: 10, scale: 2}),
  listDeadline: date("list_deadline"),
  drawDay: date("draw_day"),
  status: exchangeStatus("status").default("setup").notNull(),
  rules: jsonb("rules").$type<Record<string, unknown>>().default({}).notNull(),
  seal: text("seal"),
  drawVersion: integer("draw_version").default(0).notNull(),
  personNudgedOn: date("person_nudged_on"),
  disputedRevealRepairedAt: instant("disputed_reveal_repaired_at"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
]);

export const participants = pgTable("participants", {
  familyId: familyId(),
  exchangeId: uuid("exchange_id").notNull(),
  personId: uuid("person_id").notNull(),
  status: participantStatus("status").default("in").notNull(),
  joinedAt: instant("joined_at"),
  seenVersion: integer("seen_version"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.exchangeId, table.personId]}),
  foreignKey({
    name: "participants_exchange_fk",
    columns: [table.familyId, table.exchangeId],
    foreignColumns: [exchanges.familyId, exchanges.id],
  }),
  foreignKey({
    name: "participants_person_fk",
    columns: [table.familyId, table.personId],
    foreignColumns: [people.familyId, people.id],
  }),
]);

export const keepApart = pgTable("keep_apart", {
  familyId: familyId(),
  exchangeId: uuid("exchange_id").notNull(),
  personA: uuid("person_a").notNull(),
  personB: uuid("person_b").notNull(),
  reason: keepApartReason("reason").notNull(),
}, (table) => [
  primaryKey({columns: [table.familyId, table.exchangeId, table.personA, table.personB]}),
  check("keep_apart_ordered_pair", sql`${table.personA} < ${table.personB}`),
  foreignKey({
    name: "keep_apart_person_a_fk",
    columns: [table.familyId, table.exchangeId, table.personA],
    foreignColumns: [participants.familyId, participants.exchangeId, participants.personId],
  }),
  foreignKey({
    name: "keep_apart_person_b_fk",
    columns: [table.familyId, table.exchangeId, table.personB],
    foreignColumns: [participants.familyId, participants.exchangeId, participants.personId],
  }),
]);

export const items = pgTable("items", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  ownerId: uuid("owner_id").notNull(),
  kind: itemKind("kind").notNull(),
  title: text("title").notNull(),
  note: text("note"),
  url: text("url"),
  imageKey: text("image_key"),
  price: numeric("price", {precision: 10, scale: 2}),
  store: text("store"),
  /** The retired "Really want this" choice: no longer set or shown; kept so deploys need no migration. */
  starred: boolean("starred").default(false).notNull(),
  position: integer("position").default(0).notNull(),
  preview: jsonb("preview").$type<Record<string, unknown>>(),
  /**
   * The thing on someone else's list this one was copied from ("Add to my list too"). Never shown to anyone:
   * it only tells the copier's view of that list that the thing is already theirs. No foreign key, because
   * items are archived rather than deleted, and the copy stays when the original goes.
   */
  copiedFromItemId: uuid("copied_from_item_id"),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
  archivedAt: instant("archived_at"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  index("items_owner_position_idx").on(table.familyId, table.ownerId, table.position),
  index("items_copied_from_idx").on(table.familyId, table.ownerId, table.copiedFromItemId)
    .where(sql`${table.archivedAt} is null`),
  foreignKey({
    name: "items_owner_fk",
    columns: [table.familyId, table.ownerId],
    foreignColumns: [people.familyId, people.id],
  }),
]);

export const sizes = pgTable("sizes", {
  familyId: familyId(),
  personId: uuid("person_id").notNull(),
  kind: text("kind").notNull(),
  value: text("value").notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
}, (table) => [
  primaryKey({columns: [table.familyId, table.personId, table.kind]}),
  foreignKey({
    name: "sizes_person_fk",
    columns: [table.familyId, table.personId],
    foreignColumns: [people.familyId, people.id],
  }),
]);

export const aboutMe = pgTable("about_me", {
  familyId: familyId(),
  personId: uuid("person_id").notNull(),
  likes: text("likes"),
  dislikes: text("dislikes"),
  allergies: text("allergies"),
  colors: text("colors"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.personId]}),
  foreignKey({
    name: "about_me_person_fk",
    columns: [table.familyId, table.personId],
    foreignColumns: [people.familyId, people.id],
  }),
]);

/** Stored claim baseline; lifecycle and photo identity rules live in server/lists/claims/changes.ts. */
export type ClaimSeen = {
  title: string; note: string | null; url: string | null; store: string | null; price: string | null;
  imageKey?: string | null;
};

export const claims = pgTable("claims", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  itemId: uuid("item_id").notNull(),
  exchangeId: uuid("exchange_id"),
  claimerId: uuid("claimer_id").notNull(),
  boughtAt: instant("bought_at"),
  wrappedAt: instant("wrapped_at"),
  seen: jsonb("seen").$type<ClaimSeen>(),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  uniqueIndex("claims_one_per_item").on(table.familyId, table.itemId),
  index("claims_claimer_idx").on(table.familyId, table.claimerId),
  foreignKey({
    name: "claims_item_fk",
    columns: [table.familyId, table.itemId],
    foreignColumns: [items.familyId, items.id],
  }),
  foreignKey({
    name: "claims_claimer_fk",
    columns: [table.familyId, table.claimerId],
    foreignColumns: [people.familyId, people.id],
  }),
  foreignKey({
    name: "claims_exchange_fk",
    columns: [table.familyId, table.exchangeId],
    foreignColumns: [exchanges.familyId, exchanges.id],
  }),
]);

const bytea = customType<{data: Buffer}>({dataType: () => "bytea"});
export const answerState = pgEnum("answer_state", ["none", "translating", "ready"]);

/**
 * Questions anyone may ask on someone else's list, all year; everyone in the family reads them. The asker is
 * sealed with the app's key (server/lists/questions.ts) and never leaves the server. Each question and answer is
 * kept only as the model's English and Spanish rewrites (server/lists/translate.ts), never as typed: the owner's
 * typed answer waits sealed in `answer_pending` only until it is rewritten. Closing the season deletes them all.
 */
export const listQuestions = pgTable("list_questions", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  ownerId: uuid("owner_id").notNull(),
  askerSealed: bytea("asker_sealed").notNull(),
  textEn: text("text_en").notNull(),
  textEs: text("text_es").notNull(),
  answerEn: text("answer_en"),
  answerEs: text("answer_es"),
  answerPending: bytea("answer_pending"),
  answerState: answerState("answer_state").default("none").notNull(),
  /** For order and the daily limit only; never shown. */
  createdAt: instant("created_at").defaultNow().notNull(),
  answeredAt: instant("answered_at"),
  removedAt: instant("removed_at"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  index("list_questions_owner_idx").on(table.familyId, table.ownerId, table.createdAt),
  check("list_questions_answer_pair", sql`(${table.answerEn} is null) = (${table.answerEs} is null)`),
  check("list_questions_pending_state", sql`(${table.answerPending} is null) = (${table.answerState} <> 'translating')`),
  foreignKey({
    name: "list_questions_owner_fk",
    columns: [table.familyId, table.ownerId],
    foreignColumns: [people.familyId, people.id],
  }).onDelete("cascade"),
]);

export const outbox = pgTable("outbox", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  personId: uuid("person_id").notNull(),
  channel: messageChannel("channel").notNull(),
  template: text("template").notNull(),
  language: language("language").notNull(),
  status: messageStatus("status").notNull(),
  requesterName: text("requester_name"),
  dedupeKey: text("dedupe_key"),
  pushAttempts: integer("push_attempts").default(0).notNull(),
  createdAt: instant("created_at").defaultNow().notNull(),
  /** A notice held back until then (a list question's owner hears later, so the timing names nobody). */
  deliverAfter: instant("deliver_after"),
  sentAt: instant("sent_at"),
  readAt: instant("read_at"),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  uniqueIndex("outbox_dedupe_idx").on(table.familyId, table.personId, table.dedupeKey),
  index("outbox_person_created_idx").on(table.familyId, table.personId, table.createdAt),
  index("outbox_pending_idx").on(table.familyId, table.createdAt).where(sql`${table.status} = 'pending'`),
  check("outbox_requester_is_pin_reset", sql`${table.requesterName} is null or ${table.template} = 'pin-reset-request'`),
  foreignKey({
    name: "outbox_person_fk",
    columns: [table.familyId, table.personId],
    foreignColumns: [people.familyId, people.id],
  }),
]);

export const audit = pgTable("audit", {
  familyId: familyId(),
  id: uuid("id").defaultRandom().notNull(),
  actorId: uuid("actor_id"),
  action: text("action").notNull(),
  target: text("target"),
  at: instant("at").defaultNow().notNull(),
}, (table) => [
  primaryKey({columns: [table.familyId, table.id]}),
  foreignKey({
    name: "audit_actor_fk",
    columns: [table.familyId, table.actorId],
    foreignColumns: [people.familyId, people.id],
  }),
]);
