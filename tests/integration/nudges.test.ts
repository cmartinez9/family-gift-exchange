import {createECDH, randomBytes, randomUUID} from "node:crypto";
import {and, eq, inArray, sql} from "drizzle-orm";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {signInDevice} from "../../src/server/auth/access";
import {actFor} from "../../src/server/auth/security";
import {pinCredentials} from "../../src/server/auth/schema";
import {digest, secret} from "../../src/server/auth/session";
import {withFamily} from "../../src/server/db/client";
import {exchanges, families, items, outbox, participants, people, sizes} from "../../src/server/db/schema";
import {deliverPendingPushForFamily} from "../../src/server/messages/delivery";
import {listNotifications} from "../../src/server/messages/inbox";
import {noteEmptyListViewed, nudgedToday, nudgeKey, nudgeList, nudgeUnopened, organizerNudgeNeeds, personNudgeKey, queueViewedNudges} from "../../src/server/messages/nudges";
import type {PushSender} from "../../src/server/messages/push";
import {listNudges} from "../../src/server/messages/schema";
import {subscribePush} from "../../src/server/messages/subscriptions";

vi.mock("server-only", () => ({}));

// 10:00 in Chicago on Dec 10; the next exchange day starts at 06:00 UTC on Dec 11.
const now = new Date("2033-01-10T16:00:00Z");
const later = new Date("2033-01-11T02:00:00Z");
const nextDay = new Date("2033-01-11T16:00:00Z");
const familyId = randomUUID();
const otherFamilyId = randomUUID();
const exchangeId = randomUUID();
const otherExchangeId = randomUUID();

const ids = {
  organizer: randomUUID(), giver: randomUUID(), empty: randomUUID(), started: randomUUID(),
  helper: randomUUID(), lookedAfter: randomUUID(), notJoined: randomUUID(), out: randomUUID(), outsider: randomUUID(),
};
const names = {
  organizer: "Hollyhock", giver: "Tinselby", empty: "Brambly", started: "Quillfern",
  helper: "Mossling", lookedAfter: "Pipwick", notJoined: "Larkspur", out: "Driftmere", outsider: "Fennbury",
};

type TestViewer = {familyId: string; personId: string; actingAs: string; sessionId: string; isOrganizer: boolean};
const viewers: Record<string, TestViewer> = {};

function browserSubscription() {
  const ecdh = createECDH("prime256v1");
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/test-${randomUUID()}`,
    keys: {p256dh: ecdh.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url")},
  };
}

async function signIn(personId: string, actingAs = personId, tenant = familyId) {
  return withFamily(tenant, async (tx) => {
    const session = await signInDevice(tx, tenant, personId, {hash: digest(secret()), kind: "iphone", network: null}, new Date());
    const viewer = {familyId: tenant, personId, actingAs: personId, sessionId: session.id, isOrganizer: personId === ids.organizer};
    if (actingAs !== personId) await actFor(tx, viewer, actingAs);
    return {...viewer, actingAs};
  });
}

const nudges = () => withFamily(familyId, (tx) => tx.select().from(listNudges));
const notices = () => withFamily(familyId, (tx) => tx.select().from(outbox));

beforeEach(async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", undefined);
  await withFamily(familyId, async (tx) => {
    await tx.insert(families).values({id: familyId, name: "Nudge test"});
    await tx.insert(people).values([
      {id: ids.organizer, displayName: names.organizer, role: "organizer" as const},
      {id: ids.giver, displayName: names.giver},
      {id: ids.empty, displayName: names.empty, language: "es" as const},
      {id: ids.started, displayName: names.started},
      {id: ids.helper, displayName: names.helper},
      {id: ids.notJoined, displayName: names.notJoined},
      {id: ids.out, displayName: names.out},
    ].map((person) => ({...person, familyId})));
    await tx.insert(people).values({familyId, id: ids.lookedAfter, displayName: names.lookedAfter, helperId: ids.helper});
    await tx.insert(pinCredentials).values([ids.organizer, ids.giver, ids.empty, ids.started, ids.helper, ids.out]
      .map((personId) => ({familyId, personId})));
    await tx.insert(exchanges).values({familyId, id: exchangeId, name: "Winter", status: "locked", drawVersion: 1});
    await tx.insert(participants).values(Object.entries(ids).filter(([key]) => key !== "outsider").map(([key, personId]) => ({
      familyId, exchangeId, personId, status: key === "out" ? "out" as const : "in" as const,
      seenVersion: key === "started" ? 1 : null,
    })));
    await tx.insert(items).values({familyId, ownerId: ids.started, kind: "note", title: "Wool socks"});
    // started has a list and all their main sizes, so there is nothing to nudge them for
    await tx.insert(sizes).values([["tops", "M"], ["bottoms", "M"], ["shoeSystem", "us-women"], ["shoes", "8"]]
      .map(([kind, value]) => ({familyId, personId: ids.started, kind, value})));
  });
  await withFamily(otherFamilyId, async (tx) => {
    await tx.insert(families).values({id: otherFamilyId, name: "Other nudge test"});
    await tx.insert(people).values({familyId: otherFamilyId, id: ids.outsider, displayName: names.outsider});
    await tx.insert(exchanges).values({familyId: otherFamilyId, id: otherExchangeId, name: "Other"});
  });
  for (const key of ["organizer", "giver", "empty", "helper"] as const) viewers[key] = await signIn(ids[key]);
  viewers.helping = await signIn(ids.helper, ids.lookedAfter);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const id of [familyId, otherFamilyId]) {
    await withFamily(id, (tx) => tx.delete(families).where(eq(families.id, id)));
  }
});

it("lets an organizer nudge someone with an empty list once a day, in their language", async () => {
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, now)).toBe("sent");
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, later)).toBe("already");
  expect(await nudgedToday(viewers.organizer, exchangeId, later)).toEqual([ids.empty]);

  expect(await notices()).toMatchObject([{
    personId: ids.empty, language: "es", status: "captured", requesterName: null, dedupeKey: nudgeKey(exchangeId, "2033-01-10"),
  }]);
  const [inbox] = await listNotifications(viewers.empty);
  expect(inbox).toMatchObject({title: "Tu lista de deseos te espera", isRead: false});
  for (const name of Object.values(names)) expect(`${inbox.title} ${inbox.body}`).not.toContain(name);

  expect(await nudgedToday(viewers.organizer, exchangeId, nextDay)).toEqual([]);
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, nextDay)).toBe("sent");
  expect(await notices()).toHaveLength(2);
  // yesterday's button state is cleared once a new day's nudge is pressed
  expect((await nudges()).map(({day}) => day)).toEqual(["2033-01-11"]);
});

it.each([
  {sizes: [["tops", "M"], ["bottoms", "M"], ["shoeSystem", "eu"], ["shoes", "38"]], noClothes: false, template: "list-nudge"},
  {sizes: [], noClothes: true, template: "list-nudge"},
  {sizes: [["tops", "M"], ["shoes", "38"]], noClothes: false, template: "list-sizes-nudge"},
  {sizes: [], noClothes: false, template: "list-sizes-nudge"},
])("asks an empty list for $template when sizes are $sizes and no clothes is $noClothes", async ({sizes: given, noClothes, template}) => {
  await withFamily(familyId, async (tx) => {
    await tx.update(people).set({noClothes}).where(eq(people.id, ids.empty));
    if (given.length) await tx.insert(sizes).values(given.map(([kind, value]) => ({familyId, personId: ids.empty, kind, value})));
  });
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, now)).toBe("sent");
  expect(await notices()).toMatchObject([{personId: ids.empty, template, dedupeKey: nudgeKey(exchangeId, "2033-01-10")}]);
});

it("lets an organizer nudge someone with a list but missing sizes, telling them to add sizes", async () => {
  await withFamily(familyId, async (tx) => {
    await tx.insert(items).values({familyId, ownerId: ids.empty, kind: "note", title: "A scarf"});
    // only More sizes, which never count
    await tx.insert(sizes).values([["tops", "M"], ["ring", "6"], ["hat", "M"]].map(([kind, value]) => ({familyId, personId: ids.empty, kind, value})));
  });
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, now)).toBe("sent");
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, later)).toBe("already");
  expect(await notices()).toMatchObject([{personId: ids.empty, language: "es", template: "sizes-nudge", requesterName: null}]);
  const [inbox] = await listNotifications(viewers.empty);
  expect(inbox).toMatchObject({title: "Faltan tus tallas", isRead: false});
  for (const identity of [...Object.values(names), ...Object.values(ids), "M", "6"]) {
    expect(`${inbox.title} ${inbox.body}`).not.toContain(identity);
  }
  // once the sizes are done there is nothing left to ask for
  await withFamily(familyId, (tx) => tx.update(people).set({noClothes: true}).where(eq(people.id, ids.empty)));
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, nextDay)).toBe("unavailable");
});

it("tells organizers who still needs a list or sizes, without the size values", async () => {
  await withFamily(familyId, async (tx) => {
    await tx.insert(sizes).values([["tops", "L"], ["waist", "32"], ["length", "30"]].map(([kind, value]) => ({familyId, personId: ids.giver, kind, value})));
    await tx.update(people).set({noClothes: true}).where(eq(people.id, ids.helper));
  });
  const needs = await organizerNudgeNeeds(viewers.organizer, exchangeId);
  expect(needs.get(ids.started)).toEqual({list: false, sizes: []});
  expect(needs.get(ids.giver)).toEqual({list: true, sizes: ["shoes"]});
  expect(needs.get(ids.helper)).toEqual({list: true, sizes: []});
  expect(needs.get(ids.empty)).toEqual({list: true, sizes: ["tops", "bottoms", "shoes"]});
  // people who are out or in another family are not listed
  expect(needs.has(ids.out)).toBe(false);
  expect(needs.has(ids.outsider)).toBe(false);
  expect(JSON.stringify([...needs])).not.toMatch(/"(L|32|30)"/);
  expect(await organizerNudgeNeeds(viewers.giver, exchangeId)).toEqual(new Map());
  expect(await organizerNudgeNeeds(viewers.helping, exchangeId)).toEqual(new Map());
  expect(await organizerNudgeNeeds(viewers.organizer, "not-an-exchange")).toEqual(new Map());
});

it("nudges only people who can get it and only for organizers acting as themselves", async () => {
  expect(await nudgeList(viewers.giver, exchangeId, ids.empty, now)).toBe("forbidden");
  const organizerHelping = await signIn(ids.organizer);
  await withFamily(familyId, (tx) => tx.update(people).set({helperId: ids.organizer}).where(eq(people.id, ids.notJoined)));
  const asOther = await withFamily(familyId, async (tx) => {
    await actFor(tx, organizerHelping, ids.notJoined);
    return {...organizerHelping, actingAs: ids.notJoined};
  });
  expect(await nudgeList(asOther, exchangeId, ids.empty, now)).toBe("forbidden");
  await withFamily(familyId, (tx) => tx.update(people).set({helperId: null}).where(eq(people.id, ids.notJoined)));

  for (const personId of [ids.organizer, ids.started, ids.out, ids.outsider, "not-a-person"]) {
    expect(await nudgeList(viewers.organizer, exchangeId, personId, now)).toBe("unavailable");
  }
  expect(await nudgeList(viewers.organizer, otherExchangeId, ids.empty, now)).toBe("unavailable");
  expect(await nudgeList({...viewers.organizer, familyId: otherFamilyId}, otherExchangeId, ids.outsider, now)).toBe("forbidden");

  await withFamily(familyId, (tx) => tx.update(exchanges).set({status: "closed"}).where(eq(exchanges.id, exchangeId)));
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, now)).toBe("unavailable");
  expect(await notices()).toEqual([]);
  expect(await nudgedToday(viewers.giver, exchangeId, now)).toEqual([]);
});

it.each(["en", "es"] as const)("reminds unopened participants privately in %s without reporting their identities", async (language) => {
  await withFamily(familyId, async (tx) => {
    await tx.update(people).set({language}).where(eq(people.id, ids.started));
    await tx.update(participants).set({seenVersion: 1});
    await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.started));
  });
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.started, now)).toBe(false);
  expect(await nudgeList(viewers.organizer, exchangeId, ids.started, now)).toBe("unavailable");
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("sent");
  expect(await nudgeUnopened(viewers.organizer, exchangeId, later)).toBe("already");
  expect(await notices()).toMatchObject([{
    personId: ids.started, language, template: "person-nudge", requesterName: null, dedupeKey: personNudgeKey(exchangeId, "2033-01-10"),
  }]);
  const [notice] = await listNotifications(await signIn(ids.started));
  expect(notice.title).toBe(language === "es" ? "Tu persona te espera" : "Your person is waiting");
  for (const identity of [...Object.values(names), ...Object.values(ids)]) {
    expect(`${notice.title} ${notice.body}`).not.toContain(identity);
  }
  await withFamily(familyId, (tx) => tx.update(participants).set({seenVersion: 1}).where(eq(participants.personId, ids.started)));
  expect(await nudgeUnopened(viewers.organizer, exchangeId, nextDay)).toBe("sent");
  expect(await notices()).toHaveLength(1);
  expect(await nudgeList(viewers.organizer, exchangeId, ids.started, nextDay)).toBe("unavailable");
});

it.each([
  {unopened: []}, {unopened: [ids.started]}, {unopened: [ids.giver, ids.started]},
  {unopened: [ids.organizer, ids.giver, ids.empty, ids.started, ids.helper, ids.lookedAfter, ids.notJoined]},
])("keeps organizer responses identical with unopened participants $unopened", async ({unopened}) => {
  await withFamily(familyId, async (tx) => {
    await tx.update(participants).set({seenVersion: 1});
    for (const personId of unopened) {
      await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, personId));
    }
  });
  const responses = [
    await nudgeList(viewers.organizer, exchangeId, ids.started, now),
    await nudgedToday(viewers.organizer, exchangeId, now),
    await nudgeUnopened(viewers.organizer, exchangeId, now),
    await nudgeUnopened(viewers.organizer, exchangeId, later),
    await nudgedToday(viewers.organizer, exchangeId, later),
    await nudgeList(viewers.organizer, exchangeId, ids.started, later),
  ];
  expect(responses).toEqual(["unavailable", [], "sent", "already", [], "unavailable"]);
  const queued = await notices();
  expect(queued.map(({personId}) => personId).sort()).toEqual([...unopened].sort());
  expect(queued.every(({template}) => template === "person-nudge")).toBe(true);
});

it("does not identify a giver after their opening causes an automatic notice", async () => {
  const others = [ids.giver, ids.empty, ids.helper, ids.lookedAfter, ids.notJoined];
  await withFamily(familyId, async (tx) => {
    await tx.insert(items).values(others.map((ownerId) => ({familyId, ownerId, kind: "note" as const, title: "A scarf"})));
    await tx.update(people).set({noClothes: true}).where(inArray(people.id, others));
  });
  const before = await Promise.all([...others, ids.started].map((personId) => nudgeList(viewers.organizer, exchangeId, personId, now)));
  await withFamily(familyId, (tx) => tx.update(participants).set({seenVersion: 1}).where(eq(participants.personId, ids.giver)));
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.organizer, now)).toBe(true);
  await queueViewedNudges(later);
  // the organizer gave no sizes, so the visit's notice asks for both, as an organizer's nudge would
  expect(await listNotifications(viewers.organizer)).toMatchObject([{template: "list-sizes-nudge"}]);
  const after = await Promise.all([...others, ids.started].map((personId) => nudgeList(viewers.organizer, exchangeId, personId, later)));
  expect(before).toEqual([...others, ids.started].map(() => "unavailable"));
  expect(after).toEqual(before);
  expect(await nudgedToday(viewers.organizer, exchangeId, later)).toEqual([]);
  expect(await nudgeUnopened(viewers.organizer, exchangeId, later)).toBe("sent");
});

it("limits bulk reminders to one exchange day across organizers and concurrent requests", async () => {
  await withFamily(familyId, async (tx) => {
    await tx.update(people).set({role: "co_organizer"}).where(eq(people.id, ids.helper));
    await tx.update(participants).set({seenVersion: 1});
    await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.started));
  });
  expect(await Promise.all([
    nudgeUnopened(viewers.organizer, exchangeId, now), nudgeUnopened(viewers.helper, exchangeId, now),
  ]).then((results) => results.sort())).toEqual(["already", "sent"]);
  expect(await notices()).toHaveLength(1);
  await withFamily(familyId, (tx) => tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.giver)));
  expect(await nudgeUnopened(viewers.helper, exchangeId, later)).toBe("already");
  expect(await notices()).toHaveLength(1);
  expect(await nudgeUnopened(viewers.organizer, exchangeId, nextDay)).toBe("sent");
  expect((await notices()).map(({personId}) => personId).sort()).toEqual([ids.started, ids.started, ids.giver].sort());
});

it("keeps the bulk reminder limit scoped to each exchange", async () => {
  const secondExchangeId = randomUUID();
  await withFamily(familyId, async (tx) => {
    await tx.update(participants).set({seenVersion: 1});
    await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.started));
    await tx.insert(exchanges).values({familyId, id: secondExchangeId, name: "Another season", status: "drawn", drawVersion: 1});
    await tx.insert(participants).values({familyId, exchangeId: secondExchangeId, personId: ids.started});
  });
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("sent");
  expect(await nudgeUnopened(viewers.organizer, secondExchangeId, later)).toBe("sent");
  expect((await notices()).map(({dedupeKey}) => dedupeKey).sort())
    .toEqual([personNudgeKey(exchangeId, "2033-01-10"), personNudgeKey(secondExchangeId, "2033-01-10")].sort());
});

it("excludes people who left or were removed and follows the current draw version", async () => {
  await withFamily(familyId, async (tx) => {
    await tx.update(participants).set({seenVersion: 1});
    await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.out));
    await tx.update(people).set({removedAt: new Date()}).where(eq(people.id, ids.giver));
    await tx.update(participants).set({seenVersion: null}).where(eq(participants.personId, ids.giver));
  });
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("sent");
  expect(await notices()).toEqual([]);
  await withFamily(familyId, (tx) => tx.update(exchanges).set({drawVersion: 2}).where(eq(exchanges.id, exchangeId)));
  expect(await nudgeUnopened(viewers.organizer, exchangeId, nextDay)).toBe("sent");
  const recipients = (await notices()).map(({personId}) => personId);
  expect(recipients).toContain(ids.started);
  expect(recipients).not.toContain(ids.out);
  expect(recipients).not.toContain(ids.giver);
});

it("requires an organizer acting as themselves and a drawn, open exchange for bulk reminders", async () => {
  expect(await nudgeUnopened(viewers.giver, exchangeId, now)).toBe("forbidden");
  expect(await nudgeUnopened(viewers.helping, exchangeId, now)).toBe("forbidden");
  const organizerHelping = await signIn(ids.organizer);
  await withFamily(familyId, async (tx) => {
    await tx.update(people).set({helperId: ids.organizer}).where(eq(people.id, ids.notJoined));
    await actFor(tx, organizerHelping, ids.notJoined);
  });
  expect(await nudgeUnopened({...organizerHelping, actingAs: ids.notJoined}, exchangeId, now)).toBe("forbidden");
  expect(await nudgeUnopened(viewers.organizer, otherExchangeId, now)).toBe("unavailable");
  expect(await nudgeUnopened(viewers.organizer, "not-an-exchange", now)).toBe("unavailable");
  await withFamily(familyId, async (tx) => {
    await tx.update(exchanges).set({status: "open", drawVersion: 0}).where(eq(exchanges.id, exchangeId));
  });
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("unavailable");
  await withFamily(familyId, (tx) => tx.update(exchanges).set({status: "closed", drawVersion: 1}).where(eq(exchanges.id, exchangeId)));
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("unavailable");
  expect(await notices()).toEqual([]);
});

it("keeps a Not started participant's nudge in their inbox until they join", async () => {
  expect(await nudgeList(viewers.organizer, exchangeId, ids.notJoined, now)).toBe("sent");
  expect(await nudgeList(viewers.organizer, exchangeId, ids.notJoined, later)).toBe("already");
  await withFamily(familyId, (tx) => tx.insert(pinCredentials).values({familyId, personId: ids.notJoined, joinedAt: new Date()}));
  const inbox = await listNotifications(await signIn(ids.notJoined));
  expect(inbox).toMatchObject([{title: "Your wishlist is waiting"}]);
});

it("still reminds someone to open their person after a list nudge earlier the same day", async () => {
  // the QA repro: Nudge someone with no list who hasn't opened their person, then remind the unopened
  await withFamily(familyId, (tx) => tx.update(people).set({noClothes: true}).where(eq(people.id, ids.empty)));
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, now)).toBe("sent");
  expect(await nudgeUnopened(viewers.organizer, exchangeId, later)).toBe("sent");
  await queueViewedNudges(later);
  const mine = async () => (await notices()).filter(({personId}) => personId === ids.empty);
  expect((await mine()).map(({template, dedupeKey}) => [template, dedupeKey]).sort()).toEqual([
    ["list-nudge", nudgeKey(exchangeId, "2033-01-10")], ["person-nudge", personNudgeKey(exchangeId, "2033-01-10")],
  ]);
  expect((await listNotifications(viewers.empty)).map(({title}) => title).sort())
    .toEqual(["Tu lista de deseos te espera", "Tu persona te espera"].sort());
  // each kind stays at one a day: a same-day repeat of either sends nothing more
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, later)).toBe("already");
  expect(await nudgeUnopened(viewers.organizer, exchangeId, later)).toBe("already");
  expect(await mine()).toHaveLength(2);
  expect(await nudgeUnopened(viewers.organizer, exchangeId, nextDay)).toBe("sent");
  expect((await mine()).filter(({template}) => template === "person-nudge")).toHaveLength(2);
});

it("keeps a visit's list nudge and the open-your-person reminder apart on the same day", async () => {
  await withFamily(familyId, (tx) => tx.update(participants).set({seenVersion: 1}).where(eq(participants.personId, ids.giver)));
  expect(await nudgeUnopened(viewers.organizer, exchangeId, now)).toBe("sent");
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.empty, now)).toBe(true);
  await queueViewedNudges(later);
  expect((await notices()).filter(({personId}) => personId === ids.empty).map(({template}) => template).sort())
    .toEqual(["list-sizes-nudge", "person-nudge"]);
});

it.each(["list-nudge", "person-nudge"] as const)("expires yesterday's retried %s before delivering today's nudge", async (template) => {
  vi.stubEnv("VERCEL_ENV", "production");
  await subscribePush(viewers.empty, browserSubscription());
  const sender = vi.fn<PushSender>().mockResolvedValue("sent");
  const [{id}] = await withFamily(familyId, (tx) => tx.insert(outbox).values({
    familyId, personId: ids.empty, channel: "push", language: "es", template, status: "pending",
    dedupeKey: nudgeKey(exchangeId, "yesterday"), pushAttempts: 1,
    createdAt: new Date(Date.now() - 48 * 60 * 60_000),
  }).returning({id: outbox.id}));
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty)).toBe("sent");
  await deliverPendingPushForFamily(familyId, sender);
  expect(sender).toHaveBeenCalledOnce();
  expect(sender.mock.calls[0][1].tag).not.toBe(id);
  expect(sender.mock.calls[0][2]).toBeGreaterThan(0);
  expect(sender.mock.calls[0][2]).toBeLessThanOrEqual(25 * 60 * 60);
  const rows = await notices();
  expect(rows.find((row) => row.id === id)).toMatchObject({status: "skipped", pushAttempts: 2});
  expect(rows.find((row) => row.id !== id)).toMatchObject({status: "sent"});
  expect(await listNotifications(viewers.empty)).toHaveLength(2);
});

it("reaches a looked-after person through their helper's phone without the details", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  await subscribePush(viewers.helper, browserSubscription());
  expect(await nudgeList(viewers.organizer, exchangeId, ids.lookedAfter, now)).toBe("sent");
  const sender = vi.fn<PushSender>().mockResolvedValue("sent");
  await deliverPendingPushForFamily(familyId, sender);

  expect(sender).toHaveBeenCalledTimes(1);
  expect(sender.mock.calls[0][1]).toMatchObject({title: "Family Gift Exchange", body: "You have a new notification."});
  const [inbox] = await listNotifications(viewers.helping);
  expect(inbox).toMatchObject({title: "Your wishlist is waiting"});
  expect(await notices()).toMatchObject([{personId: ids.lookedAfter, status: "sent"}]);
});

it("turns a giver's visit to an empty list into the same nudge, sent later by the daily job", async () => {
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.empty, now)).toBe(true);
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.empty, later)).toBe(true);
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.started, now)).toBe(false);
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, ids.notJoined, now)).toBe(false);
  // a helper is not nudged on their own phone for someone they look after
  expect(await noteEmptyListViewed(viewers.helper, exchangeId, ids.lookedAfter, now)).toBe(false);
  expect(await noteEmptyListViewed(viewers.giver, exchangeId, "not-a-person", now)).toBe(false);

  const waiting = await nudges();
  expect(waiting).toEqual([{familyId, exchangeId, personId: ids.empty, kind: "viewed", day: "2033-01-10"}]);
  expect(await notices()).toEqual([]);
  // the organizer's board never shows a nudge that came from a giver
  expect(await nudgedToday(viewers.organizer, exchangeId, now)).toEqual([]);

  const scoped = await withFamily(familyId, (tx) => tx.execute(sql`SELECT * FROM public.fge_nudge_work()`));
  expect(scoped.rows).toEqual([]);

  // a run on an earlier day leaves the visit waiting
  await queueViewedNudges(new Date("2033-01-09T17:00:00Z"));
  expect(await notices()).toEqual([]);
  expect(await nudges()).toHaveLength(1);

  await queueViewedNudges(later);
  const sent = await notices();
  expect(sent).toMatchObject([{personId: ids.empty, language: "es", dedupeKey: nudgeKey(exchangeId, "2033-01-10")}]);
  expect(await nudges()).toEqual([]);

  // the organizer's nudge the same day is accepted, but the person still gets one notice
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, later)).toBe("sent");
  expect(await notices()).toHaveLength(1);

  // the next day's nudge, from the organizer, reads exactly like the one from the visit
  expect(await nudgeList(viewers.organizer, exchangeId, ids.empty, nextDay)).toBe("sent");
  const inbox = await listNotifications(viewers.empty);
  expect(inbox).toHaveLength(2);
  expect(new Set(inbox.map(({title, body}) => `${title}|${body}`)).size).toBe(1);
  expect(inbox.map(({template}) => template)).toEqual(["list-sizes-nudge", "list-sizes-nudge"]);
});

it("drops a waiting nudge when the list is started, the person leaves, or the exchange closes", async () => {
  await noteEmptyListViewed(viewers.giver, exchangeId, ids.empty, now);
  await noteEmptyListViewed(viewers.giver, exchangeId, ids.lookedAfter, now);
  await noteEmptyListViewed(viewers.giver, exchangeId, ids.helper, now);
  expect(await nudges()).toHaveLength(3);

  await withFamily(familyId, async (tx) => {
    await tx.insert(items).values({familyId, ownerId: ids.empty, kind: "note", title: "A scarf"});
    await tx.update(participants).set({status: "out"}).where(and(
      eq(participants.exchangeId, exchangeId), eq(participants.personId, ids.lookedAfter),
    ));
    await tx.update(people).set({removedAt: new Date()}).where(eq(people.id, ids.helper));
  });
  await queueViewedNudges(later);
  expect(await notices()).toEqual([]);
  expect(await nudges()).toEqual([]);
});
