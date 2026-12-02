import {and, eq, isNull} from "drizzle-orm";
import type {FamilyTransaction} from "../db/database";
import {people} from "../db/schema";
import {mySizes} from "./account";
import type {Viewer} from "./index";
import {sessions} from "./schema";

/**
 * What Home's "Finish setting up" card needs to know, and the three things it remembers: a sign-in from the
 * home-screen icon (on the session), "I added it", and that the card was finished or put away (on the person).
 * None of it is shown anywhere; it only stops the app asking.
 */

/** Remembers that this session is running from the home-screen icon. True when it was not remembered yet. */
export async function rememberStandalone(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "sessionId">) {
  const rows = await tx.update(sessions).set({standalone: true}).where(and(
    eq(sessions.familyId, viewer.familyId), eq(sessions.id, viewer.sessionId), eq(sessions.standalone, false),
    isNull(sessions.revokedAt),
    // a relative's session on someone else's phone says nothing about the relative's own phone
    isNull(sessions.lentBySessionId),
  )).returning({id: sessions.id});
  return rows.length > 0;
}

/** Whether this person ever signed in, or came back, from the home-screen icon. */
export async function hasHomeScreenSignIn(tx: FamilyTransaction, familyId: string, personId: string) {
  const [row] = await tx.select({id: sessions.id}).from(sessions).where(and(
    eq(sessions.familyId, familyId), eq(sessions.personId, personId), eq(sessions.standalone, true),
    isNull(sessions.lentBySessionId),
  )).limit(1);
  return Boolean(row);
}

/** "I added it" in the home-screen guide. */
export async function rememberHomeScreenAdded(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "personId">, now: Date) {
  await tx.update(people).set({homeScreenAddedAt: now}).where(and(
    eq(people.familyId, viewer.familyId), eq(people.id, viewer.personId), isNull(people.homeScreenAddedAt),
  ));
}

/** Puts Home's "Finish setting up" card away for good, or (Undo) brings it back. */
export async function closeSetup(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "personId">, now: Date | null) {
  await tx.update(people).set({setupClosedAt: now}).where(and(eq(people.familyId, viewer.familyId), eq(people.id, viewer.personId)));
}

export type SetupState = {
  /** The card was finished or put away. */
  closed: boolean;
  /** Sizes, or "No clothes, please", are saved for the list being set up. */
  sizes: boolean;
  /** "I added it" was chosen. */
  said: boolean;
  /** A sign-in from the icon is remembered. */
  iconSignIn: boolean;
};

/** The card's state for the person signed in; sizes belong to the list they are setting up (`actingAs`). */
export async function setupState(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "personId" | "actingAs">): Promise<SetupState> {
  const [person] = await tx.select({closed: people.setupClosedAt, said: people.homeScreenAddedAt}).from(people)
    .where(and(eq(people.familyId, viewer.familyId), eq(people.id, viewer.personId)));
  const mine = await mySizes(tx, viewer.familyId, viewer.actingAs);
  const iconSignIn = await hasHomeScreenSignIn(tx, viewer.familyId, viewer.personId);
  return {
    closed: Boolean(person?.closed),
    sizes: mine.noClothes || Object.keys(mine.sizes).length > 0,
    said: Boolean(person?.said),
    iconSignIn,
  };
}
