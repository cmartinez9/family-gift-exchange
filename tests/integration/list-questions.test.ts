import {randomBytes, randomUUID} from "node:crypto";
import {send} from "@vercel/queue";
import {and, eq, sql} from "drizzle-orm";
import {afterAll, afterEach, beforeEach, expect, it, vi} from "vitest";
import {lockFamily, signInDevice} from "../../src/server/auth/access";
import {actFor} from "../../src/server/auth/security";
import {pinCredentials} from "../../src/server/auth/schema";
import {digest, secret} from "../../src/server/auth/session";
import {withFamily} from "../../src/server/db/client";
import {connectDatabase} from "../../src/server/db/database";
import {families, listQuestions, outbox, people} from "../../src/server/db/schema";
import {listNotifications} from "../../src/server/messages/inbox";
import {answerListQuestion, checkListQuestion, retryAllWaitingAnswers, retryWaitingAnswers} from "../../src/server/lists/question-rewrites";
import {
  dailyQuestionLimit, draftLifetime, getQuestionBoard, listAskedQuestions, postListQuestion, questionSummary, removeListQuestion,
  restoreListQuestion, seal, takeBackListQuestion, waitingOnHelpedLists,
} from "../../src/server/lists/questions";
import {fakeTranslate, TranslationUnavailable, type QuestionLanguage, type Translator} from "../../src/server/lists/translate";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/queue", () => ({send: vi.fn()}));

// the app cannot move a notice's time; the test's own connection can, to make a held notice due
const databaseUrl = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("The list question tests need a disposable Postgres database");
const admin = connectDatabase(databaseUrl);
afterAll(() => admin.close());

// The fictional Ortega family: Elena reads Spanish; Beto's list is kept by Rosa.
const familyId = randomUUID();
const otherFamilyId = randomUUID();
const ids = {rosa: randomUUID(), elena: randomUUID(), tomas: randomUUID(), beto: randomUUID(), outsider: randomUUID()};
const names = {rosa: "Rosa", elena: "Elena", tomas: "Tomás", beto: "Beto", outsider: "Marisol"};
type TestViewer = {familyId: string; personId: string; actingAs: string; sessionId: string; isOrganizer: boolean};
const viewers = {} as Record<"rosa" | "elena" | "tomas" | "rosaAsBeto" | "outsider", TestViewer>;

const broken: Translator = async () => {
  throw new Error("model unavailable");
};

async function signIn(personId: string, actingAs = personId, tenant = familyId) {
  return withFamily(tenant, async (tx) => {
    const session = await signInDevice(tx, tenant, personId, {hash: digest(secret()), kind: "iphone", network: null}, new Date());
    const viewer = {familyId: tenant, personId, actingAs: personId, sessionId: session.id, isOrganizer: personId === ids.rosa};
    if (actingAs !== personId) await actFor(tx, viewer, actingAs);
    return {...viewer, actingAs};
  });
}

async function ask(viewer: TestViewer, ownerId: string, text: string, language: QuestionLanguage = "en") {
  const checked = await checkListQuestion(viewer, ownerId, text, language, fakeTranslate);
  const posted = await postListQuestion(viewer, ownerId, checked.draft);
  return {...checked, id: posted.id};
}

const rows = () => withFamily(familyId, (tx) => tx.select().from(listQuestions));
const notices = () => withFamily(familyId, (tx) => tx.select().from(outbox));

beforeEach(async () => {
  vi.mocked(send).mockReset().mockResolvedValue({messageId: "queued-notice"});
  vi.stubEnv("ASSIGNMENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("VERCEL", undefined);
  await withFamily(familyId, async (tx) => {
    await tx.insert(families).values({id: familyId, name: "Ortega"});
    await tx.insert(people).values([
      {id: ids.rosa, displayName: names.rosa, role: "organizer" as const},
      {id: ids.elena, displayName: names.elena, language: "es" as const},
      {id: ids.tomas, displayName: names.tomas},
    ].map((person) => ({...person, familyId})));
    await tx.insert(people).values({familyId, id: ids.beto, displayName: names.beto, helperId: ids.rosa});
    await tx.insert(pinCredentials).values([ids.rosa, ids.elena, ids.tomas].map((personId) => ({familyId, personId})));
  });
  await withFamily(otherFamilyId, async (tx) => {
    await tx.insert(families).values({id: otherFamilyId, name: "Other"});
    await tx.insert(people).values({familyId: otherFamilyId, id: ids.outsider, displayName: names.outsider});
    await tx.insert(pinCredentials).values({familyId: otherFamilyId, personId: ids.outsider});
  });
  viewers.rosa = await signIn(ids.rosa);
  viewers.elena = await signIn(ids.elena);
  viewers.tomas = await signIn(ids.tomas);
  viewers.rosaAsBeto = await signIn(ids.rosa, ids.beto);
  viewers.outsider = await signIn(ids.outsider, ids.outsider, otherFamilyId);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const id of [familyId, otherFamilyId]) {
    await withFamily(id, (tx) => tx.delete(families).where(eq(families.id, id)));
  }
});

it("lets anyone ask on anyone else's list, all year, and never shows who asked", async () => {
  const typed = "do you like dark chocolate or milk choc better??";
  const asked = await ask(viewers.tomas, ids.elena, typed);
  // the check shows the model's English, not the typed words
  expect(asked.text).toBe("Do you like dark or milk chocolate better?");

  const [row] = await rows();
  expect(row).toMatchObject({ownerId: ids.elena, textEn: asked.text, textEs: "¿Te gusta más el chocolate oscuro o el de leche?"});
  expect([row.textEn, row.textEs]).not.toContain(typed);
  // the asker is sealed: their id is nowhere in the row in the clear
  expect(JSON.stringify(row)).not.toContain(ids.tomas);
  expect(row.askerSealed.toString("latin1")).not.toContain(ids.tomas);

  for (const [viewer, language] of [[viewers.rosa, "en"], [viewers.elena, "es"], [viewers.tomas, "en"], [viewers.rosaAsBeto, "en"]] as const) {
    const board = await getQuestionBoard(viewer, language);
    const questions = [...board.people.flatMap(({questions: list}) => list), ...board.own.waiting, ...board.own.answered];
    expect(questions).toHaveLength(1);
    for (const question of questions) {
      // a projection carries the words and whether it is yours to know, and nothing that names the asker
      expect(Object.keys(question).sort()).toEqual(
        viewer === viewers.elena ? ["answer", "answeredToday", "id", "text", "waitingAnswer"] : ["answer", "answeredToday", "id", "mine", "text"]);
      expect(JSON.stringify(question)).not.toContain(ids.tomas);
      expect(JSON.stringify(question)).not.toContain(names.tomas);
    }
    // only the asker's own screen marks it as theirs
    expect(questions.some((question) => "mine" in question && question.mine)).toBe(viewer === viewers.tomas);
  }
  expect((await getQuestionBoard(viewers.elena, "es")).own.waiting).toEqual([
    {id: asked.id, text: "¿Te gusta más el chocolate oscuro o el de leche?", answer: null, waitingAnswer: false, answeredToday: false},
  ]);
  expect(await listAskedQuestions(viewers.tomas, "en")).toEqual([
    {id: asked.id, ownerName: names.elena, text: asked.text, answer: null, canTakeBack: true},
  ]);
  for (const viewer of [viewers.rosa, viewers.elena, viewers.rosaAsBeto]) expect(await listAskedQuestions(viewer, "en")).toEqual([]);
  expect(await questionSummary(viewers.elena)).toMatchObject({total: 1, waitingForYou: 1, newAnswers: 0});
  expect((await questionSummary(viewers.rosa)).perPerson.get(ids.elena)).toBe(1);
});

it("shows a Spanish reader only Spanish, and an English reader only English, whatever was typed", async () => {
  const fromEnglish = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  const fromSpanish = await ask(viewers.rosa, ids.tomas, "¿Café o té por la mañana?");
  const stored = new Map((await rows()).map((row) => [row.id, row]));
  await answerListQuestion(viewers.elena, fromEnglish.id, "Café, negro.", "es", fakeTranslate);
  await answerListQuestion(viewers.tomas, fromSpanish.id, "Coffee, black.", "en", fakeTranslate);

  const spanish = await getQuestionBoard(viewers.elena, "es");
  const english = await getQuestionBoard(viewers.rosa, "en");
  const shown = (board: typeof spanish) => [...board.people.flatMap(({questions}) => questions), ...board.own.answered]
    .flatMap(({text, answer}) => [text, answer]);
  expect(shown(spanish)).toEqual(expect.arrayContaining(["¿Café o té por la mañana?", "Café, negro"]));
  for (const text of shown(spanish)) {
    expect(text).not.toBe(stored.get(fromEnglish.id)!.textEn);
    expect(text).not.toMatch(/Coffee|black/);
  }
  for (const text of shown(english)) expect(text).not.toMatch(/Café|negro/);
  // asked in Spanish, Tomás's English is the model's; nobody is shown the typed words
  expect(stored.get(fromSpanish.id)).toMatchObject({textEn: "Coffee or tea in the morning?", textEs: "¿Café o té por la mañana?"});
});

it("posts nothing when a question cannot be translated, and posts only what the check showed", async () => {
  await expect(checkListQuestion(viewers.tomas, ids.elena, "FAIL-TRANSLATION, is the scarf wool?", "en", fakeTranslate))
    .rejects.toMatchObject({code: "untranslatable"});
  await expect(checkListQuestion(viewers.tomas, ids.elena, "Is the scarf wool?", "en", broken))
    .rejects.toMatchObject({code: "untranslatable"});
  expect(await rows()).toEqual([]);
  expect(await notices()).toEqual([]);

  // a question idea needs no model, in either language
  const idea = await checkListQuestion(viewers.elena, ids.tomas, "¿Qué talla usas?", "es", broken);
  expect(idea.text).toBe("¿Qué talla usas?");

  const checked = await checkListQuestion(viewers.tomas, ids.elena, "Is the scarf wool?", "en", fakeTranslate);
  const [draftId, body] = checked.draft.split(".");
  const flipped = Buffer.from(body, "base64url");
  flipped[flipped.length - 1] ^= 1;
  for (const ticket of [`${draftId}.${flipped.toString("base64url")}`, `${randomUUID()}.${body}`, `${checked.draft}.x`]) {
    await expect(postListQuestion(viewers.tomas, ids.elena, ticket)).rejects.toMatchObject({code: "expired"});
  }
  // a check is bound to the session, the profile and the list it was made for
  await expect(postListQuestion(viewers.rosa, ids.elena, checked.draft)).rejects.toMatchObject({code: "expired"});
  await expect(postListQuestion(viewers.tomas, ids.rosa, checked.draft)).rejects.toMatchObject({code: "expired"});
  expect(await rows()).toEqual([]);
  await postListQuestion(viewers.tomas, ids.elena, checked.draft);
  expect(await rows()).toMatchObject([{textEn: "EN: Is the scarf wool?", textEs: "¿ES: Is the scarf wool?"}]);
});

it("posts a sealed draft once across repeated and concurrent submissions", async () => {
  vi.stubEnv("VERCEL", "1");
  const checked = await checkListQuestion(viewers.tomas, ids.elena, "Coffee or tea in the morning?", "en", fakeTranslate);
  const expected = {id: checked.draft.split(".")[0], ownerName: names.elena};
  const posted = await Promise.all(Array.from({length: 3}, () => postListQuestion(viewers.tomas, ids.elena, checked.draft)));
  expect(posted).toEqual([expected, expected, expected]);
  expect(await postListQuestion(viewers.tomas, ids.elena, checked.draft)).toEqual(expected);
  expect(await rows()).toHaveLength(1);
  expect(await notices()).toMatchObject([{personId: ids.elena, template: "list-question-asked"}]);
  expect(send).toHaveBeenCalledOnce();
  await expect(postListQuestion(viewers.rosa, ids.elena, checked.draft)).rejects.toMatchObject({code: "expired"});
});

it("recovers an already-posted expired ticket while enforcing its bindings and rejecting expired new posts", async () => {
  vi.stubEnv("VERCEL", "1");
  const checked = await checkListQuestion(viewers.tomas, ids.elena, "Coffee or tea in the morning?", "en", fakeTranslate);
  const unposted = await checkListQuestion(viewers.tomas, ids.elena, "Is the scarf wool?", "en", fakeTranslate);
  const otherSession = await signIn(ids.tomas);
  const posted = await postListQuestion(viewers.tomas, ids.elena, checked.draft);
  const expiredAt = Date.now() + draftLifetime + 60_000;
  vi.spyOn(Date, "now").mockReturnValue(expiredAt);

  expect(await postListQuestion(viewers.tomas, ids.elena, checked.draft)).toEqual(posted);
  await expect(postListQuestion(viewers.tomas, ids.elena, unposted.draft)).rejects.toMatchObject({code: "expired"});
  await expect(postListQuestion(viewers.rosa, ids.elena, checked.draft)).rejects.toMatchObject({code: "expired"});
  await expect(postListQuestion(viewers.tomas, ids.rosa, checked.draft)).rejects.toMatchObject({code: "expired"});
  await expect(postListQuestion(otherSession, ids.elena, checked.draft)).rejects.toMatchObject({code: "expired"});
  expect(await rows()).toHaveLength(1);
  expect(await notices()).toHaveLength(1);
  expect(send).toHaveBeenCalledOnce();
});

it("never lets anyone ask on a list they can edit, and helpers ask and answer as the person they act for", async () => {
  await expect(checkListQuestion(viewers.elena, ids.elena, "Is this mine?", "es", fakeTranslate)).rejects.toMatchObject({code: "own-list"});
  // Rosa keeps Beto's list, so she answers there; acting as Beto, she cannot ask on her own list either
  await expect(checkListQuestion(viewers.rosa, ids.beto, "What size?", "en", fakeTranslate)).rejects.toMatchObject({code: "own-list"});
  await expect(checkListQuestion(viewers.rosaAsBeto, ids.rosa, "What size?", "en", fakeTranslate)).rejects.toMatchObject({code: "own-list"});
  await expect(checkListQuestion(viewers.outsider, ids.elena, "What size?", "en", fakeTranslate)).rejects.toMatchObject({code: "not-found"});
  expect((await getQuestionBoard(viewers.rosa, "en")).askable.map(({id}) => id).sort()).toEqual([ids.elena, ids.tomas].sort());

  const asBeto = await ask(viewers.rosaAsBeto, ids.elena, "Coffee or tea in the morning?");
  const toBeto = await ask(viewers.tomas, ids.beto, "Coffee or tea in the morning?");
  // the question is Beto's, not Rosa's: only Rosa acting as Beto sees it marked
  const mark = async (viewer: TestViewer) => (await getQuestionBoard(viewer, "en")).people
    .flatMap(({questions}) => questions).find(({id}) => id === asBeto.id)?.mine;
  expect(await mark(viewers.rosaAsBeto)).toBe(true);
  expect(await mark(viewers.rosa)).toBe(false);
  expect((await listAskedQuestions(viewers.rosa, "en")).map(({id}) => id)).toEqual([]);
  expect((await listAskedQuestions(viewers.rosaAsBeto, "en")).map(({id}) => id)).toEqual([asBeto.id]);

  // Beto's question waits for Rosa on Home, and she answers it as Beto
  expect(await waitingOnHelpedLists(viewers.rosa, [ids.beto])).toEqual(new Map([[ids.beto, 1]]));
  await expect(answerListQuestion(viewers.rosa, toBeto.id, "Coffee, black.", "en", fakeTranslate)).rejects.toMatchObject({code: "not-found"});
  await answerListQuestion(viewers.rosaAsBeto, toBeto.id, "Coffee, black.", "en", fakeTranslate);
  expect(await waitingOnHelpedLists(viewers.rosa, [ids.beto])).toEqual(new Map());
});

it("counts only questions needing an answer while helped-list answers await translation", async () => {
  const first = await ask(viewers.tomas, ids.beto, "Coffee or tea in the morning?");
  const second = await ask(viewers.tomas, ids.beto, "Is the scarf wool?");
  const expectWaiting = async (count: number) => {
    expect(await questionSummary(viewers.rosaAsBeto)).toMatchObject({
      total: 2, waitingForYou: count, newAnswers: 0, perPerson: new Map([[ids.beto, 2]]),
    });
    expect(await waitingOnHelpedLists(viewers.rosa, [ids.beto])).toEqual(count ? new Map([[ids.beto, count]]) : new Map());
  };
  await expectWaiting(2);

  expect(await answerListQuestion(viewers.rosaAsBeto, first.id, "Coffee, black.", "en", broken)).toEqual({pending: true});
  await expectWaiting(1);
  expect(await answerListQuestion(viewers.rosaAsBeto, second.id, "Dark, always. Nothing with nuts.", "en", broken)).toEqual({pending: true});
  await expectWaiting(0);

  expect(await retryWaitingAnswers(familyId, fakeTranslate)).toBe(2);
  await expectWaiting(0);
});

it("keeps borrowed sign-ins away from questions", async () => {
  const borrowed = {...viewers.tomas, borrowed: {lenderSessionId: viewers.rosa.sessionId, lenderPersonId: ids.rosa, hidden: false}};
  await expect(checkListQuestion(borrowed, ids.elena, "What size?", "en", fakeTranslate)).rejects.toMatchObject({code: "forbidden"});
  await expect(getQuestionBoard(borrowed, "en")).rejects.toMatchObject({code: "forbidden"});
  await expect(listAskedQuestions(borrowed, "en")).rejects.toMatchObject({code: "forbidden"});
});

it("tells the owner later, without a name, and tells the asker when the answer is in", async () => {
  const before = Date.now();
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  const [held] = await notices();
  expect(held).toMatchObject({personId: ids.elena, template: "list-question-asked", language: "es"});
  const delay = held.createdAt.getTime() - before;
  expect(delay).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
  expect(delay).toBeLessThanOrEqual(15 * 60_000 + 5000);
  // not in the inbox, and not pushed, until it is due
  expect(await listNotifications(viewers.elena)).toEqual([]);
  expect(held.deliverAfter).toEqual(held.createdAt);
  await admin.db.update(outbox).set({deliverAfter: sql`now() - interval '1 minute'`}).where(eq(outbox.id, held.id));
  const [due] = await listNotifications(viewers.elena);
  expect(due.title).toBe("Alguien preguntó sobre tu lista");
  for (const name of Object.values(names)) expect(`${due.title} ${due.body}`).not.toContain(name);

  await answerListQuestion(viewers.elena, asked.id, "Café, negro.", "es", fakeTranslate);
  const answered = (await notices()).filter(({template}) => template === "list-question-answered");
  expect(answered).toMatchObject([{personId: ids.tomas}]);
  // changing an answer tells nobody again
  await answerListQuestion(viewers.elena, asked.id, "Café con leche.", "es", fakeTranslate);
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toHaveLength(1);
  const [notice] = await listNotifications(viewers.tomas);
  expect(notice.title).toBe("Your question was answered");
  for (const name of Object.values(names)) expect(`${notice.title} ${notice.body}`).not.toContain(name);
});

it("schedules one private delayed queue message for each held notice on Vercel", async () => {
  vi.stubEnv("VERCEL", "1");
  await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  expect(send).toHaveBeenCalledOnce();
  const [[topic, payload, options]] = vi.mocked(send).mock.calls;
  expect(topic).toBe("list-question-notices");
  expect(payload).toEqual({familyId});
  expect(options!.delaySeconds).toBeGreaterThanOrEqual(299);
  expect(options!.delaySeconds).toBeLessThanOrEqual(900);
  const [held] = await notices();
  expect(Math.abs(held.deliverAfter!.getTime() - (Date.now() + options!.delaySeconds! * 1000))).toBeLessThan(2000);
  expect(await listNotifications(viewers.elena)).toEqual([]);
});

it("rolls back the question and held notice if delayed delivery cannot be scheduled", async () => {
  vi.stubEnv("VERCEL", "1");
  vi.mocked(send).mockRejectedValueOnce(new Error("queue unavailable"));
  await expect(ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?")).rejects.toThrow("queue unavailable");
  expect(await rows()).toEqual([]);
  expect(await notices()).toEqual([]);
});

it("rolls back a stalled queue publish and releases the family lock before the publish settles", async () => {
  vi.stubEnv("VERCEL", "1");
  const checked = await checkListQuestion(viewers.tomas, ids.elena, "Coffee or tea in the morning?", "en", fakeTranslate);
  const called = Promise.withResolvers<void>();
  const stalled = Promise.withResolvers<Awaited<ReturnType<typeof send>>>();
  vi.mocked(send).mockImplementationOnce(() => {
    called.resolve();
    return stalled.promise;
  });
  const observed = vi.fn<(value: unknown) => void>();
  vi.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]});
  const posting = postListQuestion(viewers.tomas, ids.elena, checked.draft).then(observed, (error: unknown) => observed({error}));
  try {
    await called.promise;
    const otherFamilyOperation = withFamily(familyId, (tx) => lockFamily(tx, familyId));
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(observed).toHaveBeenCalledOnce(), {timeout: 1000});
    expect(observed.mock.calls[0][0]).toMatchObject({error: new Error("Question notice queue publish timed out")});
    expect(await otherFamilyOperation).toBe(true);
    expect(await rows()).toEqual([]);
    expect(await notices()).toEqual([]);

    stalled.resolve({messageId: "late-notice"});
    const retried = await postListQuestion(viewers.tomas, ids.elena, checked.draft);
    expect(retried.id).toBe(checked.draft.split(".")[0]);
    expect(await rows()).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
  } finally {
    vi.useRealTimers();
    stalled.resolve({messageId: "late-notice"});
    await posting;
  }
});

it.each([
  {reason: "unavailable model", translator: broken},
  {reason: "corrupted translation", translator: async () => "Coffee, nigga."},
])("keeps an answer that cannot be translated yet sealed, shows it as waiting, and posts it on retry ($reason)", async ({translator}) => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  expect(await listAskedQuestions(viewers.tomas, "en")).toMatchObject([{id: asked.id, answer: null, canTakeBack: true}]);
  expect(await answerListQuestion(viewers.elena, asked.id, "Café, negro.", "es", translator)).toEqual({pending: true});
  const [row] = await rows();
  expect(row).toMatchObject({answerEn: null, answerEs: null, answerState: "translating"});
  expect(row.answerPending!.toString("latin1")).not.toContain("negro");
  const tomasSees = async () => (await getQuestionBoard(viewers.tomas, "en")).people[0].questions[0];
  expect(await tomasSees()).toMatchObject({answer: null});
  expect((await getQuestionBoard(viewers.elena, "es")).own.waiting).toMatchObject([{waitingAnswer: true, answer: null}]);
  // Still waiting while translation is unavailable or unusable; the asker can no longer take it back.
  expect(await retryWaitingAnswers(familyId, translator)).toBe(0);
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toEqual([]);
  await expect(takeBackListQuestion(viewers.tomas, asked.id)).rejects.toMatchObject({code: "answered"});
  expect(await listAskedQuestions(viewers.tomas, "en")).toMatchObject([{id: asked.id, answer: null, canTakeBack: false}]);

  expect(await retryWaitingAnswers(familyId, fakeTranslate)).toBe(1);
  expect(await tomasSees()).toMatchObject({answer: "Coffee, black", answeredToday: true});
  expect(await listAskedQuestions(viewers.tomas, "en")).toMatchObject([{id: asked.id, answer: "Coffee, black", canTakeBack: false}]);
  expect((await rows())[0]).toMatchObject({answerPending: null, answerState: "ready", answerEs: "Café, negro"});
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toMatchObject([{personId: ids.tomas}]);
});

it.each([
  ["none", "success", "ready"], ["ready", "success", "ready"], ["pending", "success", "ready"],
  ["none", "failure", "ready"], ["pending", "failure", "pending"], ["ready", "timeout", "pending"],
] as const)("rejects a stale answer from %s after translation %s when a newer answer is %s", async (initial, outcome, newer) => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  if (initial !== "none") await answerListQuestion(viewers.elena, asked.id, "Dark, always. Nothing with nuts.", "en", initial === "pending" ? broken : fakeTranslate);
  const translating = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const earlier = answerListQuestion(viewers.elena, asked.id, "Tea, please.", "en", async (text, from, to) => {
    translating.resolve();
    await finish.promise;
    if (outcome === "failure") throw new Error("model unavailable");
    if (outcome === "timeout") throw new TranslationUnavailable("timeout");
    return fakeTranslate(text, from, to);
  });
  try {
    await translating.promise;
    expect(await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", newer === "pending" ? broken : fakeTranslate))
      .toEqual({pending: newer === "pending"});
    const saved = await rows();
    const recordedNotices = await notices();
    finish.resolve();
    await expect(earlier).rejects.toMatchObject({code: "conflict"});
    expect(await rows()).toEqual(saved);
    expect(await notices()).toEqual(recordedNotices);
    if (newer === "pending") {
      expect(await retryWaitingAnswers(familyId, fakeTranslate)).toBe(1);
      expect((await rows())[0]).toMatchObject({answerEn: "Coffee, black", answerPending: null, answerState: "ready"});
    }
  } finally {
    finish.resolve();
    await earlier.catch(() => {});
  }
});

it.each(["success", "failure", "timeout"] as const)("rejects a stale translation %s after the owner saves the same published answer again", async (outcome) => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", fakeTranslate);
  const original = await rows();
  const recordedNotices = await notices();
  const translating = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const earlier = answerListQuestion(viewers.elena, asked.id, "Tea, please.", "en", async (text, from, to) => {
    translating.resolve();
    await finish.promise;
    if (outcome === "failure") throw new Error("model unavailable");
    if (outcome === "timeout") throw new TranslationUnavailable("timeout");
    return fakeTranslate(text, from, to);
  });
  try {
    await translating.promise;
    expect(await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", fakeTranslate)).toEqual({pending: false});
    expect(await rows()).toEqual(original);
    finish.resolve();
    await expect(earlier).rejects.toMatchObject({code: "conflict"});
    expect(await rows()).toEqual(original);
    expect(await notices()).toEqual(recordedNotices);
  } finally {
    finish.resolve();
    await earlier.catch(() => {});
  }
});

it.each([
  ["board", "unusable"], ["daily", "unusable"], ["board", "failed"], ["daily", "failed"],
] as const)("continues the %s retry past an answer with %s translation", async (path, failure) => {
  const first = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  const later = await ask(viewers.rosa, ids.elena, "Is the scarf wool?");
  await withFamily(familyId, (tx) => tx.update(listQuestions).set({createdAt: sql`now() - interval '1 day'`})
    .where(eq(listQuestions.id, first.id)));
  await answerListQuestion(viewers.elena, first.id, "Dark, always. Nothing with nuts.", "en", broken);
  await answerListQuestion(viewers.elena, later.id, "Coffee, black.", "en", broken);
  const pending = (await rows()).find(({id}) => id === first.id)!.answerPending;
  const translator: Translator = async (text, from, to) => {
    if (text.startsWith("Dark")) {
      if (failure === "failed") throw new Error("model unavailable for this answer");
      return "la la la la";
    }
    return fakeTranslate(text, from, to);
  };

  if (path === "board") expect(await retryWaitingAnswers(familyId, translator)).toBe(1);
  else await retryAllWaitingAnswers(translator);

  const stored = new Map((await rows()).map((row) => [row.id, row]));
  expect(stored.get(first.id)).toMatchObject({answerPending: pending, answerState: "translating", answerEn: null, answerEs: null});
  expect(stored.get(later.id)).toMatchObject({answerPending: null, answerState: "ready", answerEn: "Coffee, black", answerEs: "Café, negro"});
  const board = await getQuestionBoard(viewers.elena, "es");
  expect(board.own.waiting).toMatchObject([{id: first.id, waitingAnswer: true, answer: null}]);
  expect(board.own.answered).toMatchObject([{id: later.id, answer: "Café, negro"}]);
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toMatchObject([{personId: ids.rosa}]);

  expect(await retryWaitingAnswers(familyId, fakeTranslate)).toBe(1);
  expect((await rows()).find(({id}) => id === first.id)).toMatchObject({answerPending: null, answerState: "ready"});
});

it.each(["board", "daily"] as const)("paginates the %s retry beyond twenty failed answers with the same timestamp", async (path) => {
  const orderedIds = Array.from({length: 21}, () => randomUUID()).sort();
  const validId = orderedIds.at(-1)!;
  await withFamily(familyId, (tx) => tx.insert(listQuestions).values(orderedIds.map((id) => ({
    id, familyId, ownerId: ids.elena, textEn: "Coffee or tea?", textEs: "¿Café o té?",
    askerSealed: seal("asker", familyId, id, ids.tomas),
    answerState: "translating" as const,
    answerPending: seal("pending-answer", familyId, id, JSON.stringify({
      text: id === validId ? "Coffee, black." : "Dark, always. Nothing with nuts.", language: "en",
    })),
    createdAt: sql`'2020-01-01 00:00:00.123456+00'::timestamptz`,
  }))));
  const translator: Translator = (text, from, to) => text.startsWith("Dark")
    ? Promise.resolve("la la la la") : fakeTranslate(text, from, to);

  if (path === "board") expect(await retryWaitingAnswers(familyId, translator)).toBe(1);
  else await retryAllWaitingAnswers(translator);

  const stored = await rows();
  expect(stored.filter(({answerState}) => answerState === "translating")).toHaveLength(20);
  expect(stored.find(({id}) => id === validId)).toMatchObject({answerState: "ready", answerPending: null, answerEn: "Coffee, black"});
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toMatchObject([{personId: ids.tomas}]);
});

it("lets a family edit lock its question while retry publication waits for the family", async () => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", broken);
  const locked = Promise.withResolvers<number>();
  const editQuestion = Promise.withResolvers<void>();
  const editing = withFamily(familyId, async (tx) => {
    await lockFamily(tx, familyId);
    const {rows: [{pid}]} = await tx.execute<{pid: number}>(sql`select pg_backend_pid() as pid`);
    locked.resolve(pid);
    await editQuestion.promise;
    await tx.execute(sql`set local lock_timeout = '500ms'`);
    const [question] = await tx.select().from(listQuestions).where(eq(listQuestions.id, asked.id)).for("update");
    expect(question.id).toBe(asked.id);
  });
  const blocker = await locked.promise;
  const retrying = retryWaitingAnswers(familyId, fakeTranslate);
  try {
    await vi.waitFor(async () => {
      const blocked = await admin.db.execute(sql`select pid from pg_stat_activity
        where datname = current_database() and ${blocker} = any(pg_blocking_pids(pid))`);
      expect(blocked.rows.length).toBeGreaterThan(0);
    }, {timeout: 2000, interval: 10});
    editQuestion.resolve();
    await editing;
    expect(await retrying).toBe(1);
    expect((await rows())[0]).toMatchObject({answerState: "ready", answerEn: "Coffee, black"});
  } finally {
    editQuestion.resolve();
    await Promise.allSettled([editing, retrying]);
  }
});

it.each(["board", "daily"] as const)("keeps removed answers pending through the %s retry until restored", async (path) => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", broken);
  const [pending] = await rows();
  await removeListQuestion(viewers.elena, asked.id);
  const translator = vi.fn<Translator>(fakeTranslate);
  if (path === "board") expect(await retryWaitingAnswers(familyId, translator)).toBe(0);
  else await retryAllWaitingAnswers(translator);
  expect(translator).not.toHaveBeenCalled();
  expect((await rows())[0]).toMatchObject({answerState: "translating", answerPending: pending.answerPending, answerEn: null});
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toEqual([]);

  await restoreListQuestion(viewers.elena, asked.id);
  if (path === "board") expect(await retryWaitingAnswers(familyId, translator)).toBe(1);
  else await retryAllWaitingAnswers(translator);
  expect((await rows())[0]).toMatchObject({answerState: "ready", answerPending: null, answerEn: "Coffee, black"});
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toMatchObject([{personId: ids.tomas}]);
});

it("preserves a pending answer when the question is removed during translation", async () => {
  const asked = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  await answerListQuestion(viewers.elena, asked.id, "Coffee, black.", "en", broken);
  const [pending] = await rows();
  const translating = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const retrying = retryWaitingAnswers(familyId, async (text, from, to) => {
    translating.resolve();
    await finish.promise;
    return fakeTranslate(text, from, to);
  });
  try {
    await translating.promise;
    await removeListQuestion(viewers.elena, asked.id);
    finish.resolve();
    expect(await retrying).toBe(0);
    expect((await rows())[0]).toMatchObject({answerState: "translating", answerPending: pending.answerPending, answerEn: null});
    expect((await notices()).filter(({template}) => template === "list-question-answered")).toEqual([]);
  } finally {
    finish.resolve();
    await retrying;
  }
  await restoreListQuestion(viewers.elena, asked.id);
  expect(await retryWaitingAnswers(familyId, fakeTranslate)).toBe(1);
  expect((await notices()).filter(({template}) => template === "list-question-answered")).toMatchObject([{personId: ids.tomas}]);
});

it("lets the asker take back an unanswered question and the owner take one off with undo", async () => {
  const first = await ask(viewers.tomas, ids.elena, "Coffee or tea in the morning?");
  const second = await ask(viewers.rosa, ids.elena, "Is the scarf wool?");
  await expect(takeBackListQuestion(viewers.rosa, first.id)).rejects.toMatchObject({code: "not-found"});
  await expect(takeBackListQuestion(viewers.elena, first.id)).rejects.toMatchObject({code: "not-found"});
  await takeBackListQuestion(viewers.tomas, first.id);
  expect((await rows()).map(({id}) => id)).toEqual([second.id]);

  await expect(removeListQuestion(viewers.tomas, second.id)).rejects.toMatchObject({code: "not-found"});
  await removeListQuestion(viewers.elena, second.id);
  expect((await getQuestionBoard(viewers.rosa, "en")).people).toEqual([]);
  expect(await listAskedQuestions(viewers.rosa, "en")).toEqual([]);
  await restoreListQuestion(viewers.elena, second.id);
  expect((await getQuestionBoard(viewers.rosa, "en")).people[0].questions.map(({id}) => id)).toEqual([second.id]);
});

it("limits how many questions one person can ask in a day", async () => {
  let last: Awaited<ReturnType<typeof ask>> | undefined;
  for (let index = 0; index < dailyQuestionLimit; index++) last = await ask(viewers.tomas, ids.elena, `Question number ${index}?`);
  expect(await postListQuestion(viewers.tomas, ids.elena, last!.draft)).toMatchObject({id: last!.id});
  expect(await rows()).toHaveLength(dailyQuestionLimit);
  await expect(ask(viewers.tomas, ids.rosa, "One more?")).rejects.toMatchObject({code: "limit"});
  // someone else still can
  await ask(viewers.rosa, ids.elena, "One more?");
  await withFamily(familyId, (tx) => tx.update(listQuestions).set({createdAt: sql`now() - interval '2 days'`})
    .where(and(eq(listQuestions.familyId, familyId), eq(listQuestions.ownerId, ids.elena))));
  await ask(viewers.tomas, ids.rosa, "One more?");
});
