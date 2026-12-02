import {and, eq, isNull} from "drizzle-orm";
import type {FamilyTransaction} from "../db/database";
import {people} from "../db/schema";
import {mySizes} from "./account";
import type {Viewer} from "./index";
import {sessions} from "./schema";

/**
 * Setup reads and person-level writes must use the same `actingAs`, so a helper cannot close their own setup
 * using someone else's list or sizes. Icon sign-in evidence belongs to the signed-in session instead;
 * a borrowed session says nothing about the relative's own phone. See tests/integration/home-screen.test.ts.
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
export async function rememberHomeScreenAdded(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "actingAs">, now: Date) {
  await tx.update(people).set({homeScreenAddedAt: now}).where(and(
    eq(people.familyId, viewer.familyId), eq(people.id, viewer.actingAs), isNull(people.homeScreenAddedAt),
  ));
}

/** Puts Home's "Finish setting up" card away for good, or (Undo) brings it back. */
export async function closeSetup(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "actingAs">, now: Date | null) {
  await tx.update(people).set({setupClosedAt: now}).where(and(eq(people.familyId, viewer.familyId), eq(people.id, viewer.actingAs)));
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

/** The card's state for the person whose list is being set up (`actingAs`). */
export async function setupState(tx: FamilyTransaction, viewer: Pick<Viewer, "familyId" | "actingAs">): Promise<SetupState> {
  const [person] = await tx.select({closed: people.setupClosedAt, said: people.homeScreenAddedAt}).from(people)
    .where(and(eq(people.familyId, viewer.familyId), eq(people.id, viewer.actingAs)));
  const mine = await mySizes(tx, viewer.familyId, viewer.actingAs);
  const iconSignIn = await hasHomeScreenSignIn(tx, viewer.familyId, viewer.actingAs);
  return {
    closed: Boolean(person?.closed),
    sizes: mine.noClothes || Object.keys(mine.sizes).length > 0,
    said: Boolean(person?.said),
    iconSignIn,
  };
}
