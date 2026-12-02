import {randomUUID} from "node:crypto";
import {and, eq} from "drizzle-orm";
import {afterEach, expect, it, vi} from "vitest";
import {withFamily} from "../../src/server/db/client";
import {families, items, people, sizes} from "../../src/server/db/schema";
import {listCount} from "../../src/server/auth/account";
import {lendSeconds, signInDevice, type Device} from "../../src/server/auth/access";
import {createFamily, saveMember} from "../../src/server/auth/families";
import {
  closeSetup, hasHomeScreenSignIn, rememberHomeScreenAdded, rememberStandalone, setupState,
} from "../../src/server/auth/home-screen";
import {sessions} from "../../src/server/auth/schema";
import {actFor} from "../../src/server/auth/security";
import {createSession, digest, findViewer, parseSession, revalidateViewer, secret} from "../../src/server/auth/session";

vi.mock("server-only", () => ({}));

// Home's "Finish setting up" card: the remembered sign-in from the home-screen icon, "I added it", sizes, and
// the card put away. The Rivera family is fictional.

const pepper = secret();
const cleanup = new Set<string>();
const device = (): Device => ({hash: digest(secret()), kind: "iphone", network: null});

afterEach(async () => {
  for (const familyId of cleanup) {
    await withFamily(familyId, (t) => t.delete(families).where(eq(families.id, familyId)).execute());
  }
  cleanup.clear();
});

async function family() {
  const familyId = randomUUID();
  const organizer = await withFamily(familyId, (t) => createFamily(t, {
    familyId, familyName: "Rivera family", displayName: "Marisol", language: "en", pin: "4268", pepper, device: device(), now: new Date(),
  }));
  cleanup.add(familyId);
  const marisol = (await withFamily(familyId, (t) => findViewer(t, parseSession(organizer.cookie)!)))!;
  await withFamily(familyId, (t) => saveMember(t, marisol, null, {name: "Tomas", language: "es", helperId: null, householdId: null}));
  const [tomas] = await withFamily(familyId, (t) => t.select({id: people.id}).from(people)
    .where(and(eq(people.familyId, familyId), eq(people.displayName, "Tomas"))));
  return {familyId, marisol, tomas: tomas.id};
}

it("remembers a sign-in from the home-screen icon once, per person, and shows it nowhere else", async () => {
  const {familyId, marisol, tomas} = await family();
  expect(await withFamily(familyId, (t) => hasHomeScreenSignIn(t, familyId, marisol.personId))).toBe(false);
  expect(await withFamily(familyId, (t) => rememberStandalone(t, marisol))).toBe(true);
  // a second visit from the icon has nothing new to remember
  expect(await withFamily(familyId, (t) => rememberStandalone(t, marisol))).toBe(false);
  expect(await withFamily(familyId, (t) => hasHomeScreenSignIn(t, familyId, marisol.personId))).toBe(true);
  expect(await withFamily(familyId, (t) => hasHomeScreenSignIn(t, familyId, tomas))).toBe(false);
  // a new sign-in on this phone in Safari starts unremembered, but the person still has the icon
  const later = await withFamily(familyId, (t) => signInDevice(t, familyId, marisol.personId, device(), new Date()));
  const [row] = await withFamily(familyId, (t) => t.select({standalone: sessions.standalone}).from(sessions)
    .where(and(eq(sessions.familyId, familyId), eq(sessions.id, later.id))));
  expect(row.standalone).toBe(false);
  expect(await withFamily(familyId, (t) => hasHomeScreenSignIn(t, familyId, marisol.personId))).toBe(true);
});

it("does not count a relative's sign-in on someone else's phone", async () => {
  const {familyId, marisol, tomas} = await family();
  const lent = await withFamily(familyId, (t) => createSession(t, familyId, tomas, digest(secret()), "iphone", new Date(), null,
    {lenderSessionId: marisol.sessionId, seconds: lendSeconds}));
  expect(await withFamily(familyId, (t) => rememberStandalone(t, {familyId, sessionId: lent.id}))).toBe(false);
  expect(await withFamily(familyId, (t) => hasHomeScreenSignIn(t, familyId, tomas))).toBe(false);
});

it("reads the card's state: sizes for the list being set up, I added it, the icon, and put away", async () => {
  const {familyId, marisol} = await family();
  const state = () => withFamily(familyId, (t) => setupState(t, marisol));
  expect(await state()).toEqual({closed: false, sizes: false, said: false, iconSignIn: false});
  await withFamily(familyId, (t) => t.insert(sizes).values({familyId, personId: marisol.personId, kind: "shirt", value: "M"}).execute());
  await withFamily(familyId, (t) => rememberHomeScreenAdded(t, marisol, new Date()));
  await withFamily(familyId, (t) => rememberStandalone(t, marisol));
  expect(await state()).toEqual({closed: false, sizes: true, said: true, iconSignIn: true});
  await withFamily(familyId, (t) => closeSetup(t, marisol, new Date()));
  expect((await state()).closed).toBe(true);
  // Undo
  await withFamily(familyId, (t) => closeSetup(t, marisol, null));
  expect((await state()).closed).toBe(false);
});

it("counts No clothes, please as sizes done", async () => {
  const {familyId, marisol} = await family();
  await withFamily(familyId, (t) => t.update(people).set({noClothes: true}).where(eq(people.id, marisol.personId)).execute());
  expect((await withFamily(familyId, (t) => setupState(t, marisol))).sizes).toBe(true);
});

it("keeps every setup row and saved completion on the person a helper acts for", async () => {
  const {familyId, marisol, tomas} = await family();
  await withFamily(familyId, async (t) => {
    await t.update(people).set({helperId: marisol.personId, noClothes: true}).where(eq(people.id, tomas));
    await t.insert(items).values({familyId, ownerId: tomas, kind: "note", title: "Tea tin"});
    await rememberHomeScreenAdded(t, marisol, new Date());
    await rememberStandalone(t, marisol);
    await actFor(t, marisol, tomas);
  });
  const helping = (await withFamily(familyId, (t) => revalidateViewer(t, marisol)))!;
  expect(helping.actingAs).toBe(tomas);
  const state = () => withFamily(familyId, (t) => setupState(t, helping));
  const ownState = () => withFamily(familyId, (t) => setupState(t, marisol));
  expect(await withFamily(familyId, (t) => listCount(t, familyId, helping.actingAs))).toBe(1);
  expect(await withFamily(familyId, (t) => listCount(t, familyId, marisol.personId))).toBe(0);
  expect(await state()).toEqual({closed: false, sizes: true, said: false, iconSignIn: false});
  expect(await ownState()).toEqual({closed: false, sizes: false, said: true, iconSignIn: true});

  await withFamily(familyId, (t) => rememberHomeScreenAdded(t, helping, new Date()));
  expect((await state()).said).toBe(true);
  await withFamily(familyId, (t) => closeSetup(t, helping, new Date()));
  expect((await state()).closed).toBe(true);
  expect((await ownState()).closed).toBe(false);
  await withFamily(familyId, (t) => closeSetup(t, helping, null));
  expect((await state()).closed).toBe(false);

  const ownPhone = await withFamily(familyId, (t) => signInDevice(t, familyId, tomas, device(), new Date()));
  await withFamily(familyId, (t) => rememberStandalone(t, {familyId, sessionId: ownPhone.id}));
  expect((await state()).iconSignIn).toBe(true);
  await withFamily(familyId, (t) => actFor(t, helping, marisol.personId));
  expect(await ownState()).toEqual({closed: false, sizes: false, said: true, iconSignIn: true});
});
