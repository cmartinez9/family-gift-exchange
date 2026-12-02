"use server";

import {getViewer} from "@/server/auth";
import {closeSetup, rememberHomeScreenAdded, rememberStandalone} from "@/server/auth/home-screen";
import {withFamily} from "@/server/db/client";

/**
 * The page is running from the home-screen icon: remember it on this session, so the app stops asking.
 * "signedOut" asks the phone to try again after the next sign-in; "changed" means Home has something to tick.
 */
export async function rememberIconSignIn(): Promise<"stored" | "changed" | "signedOut"> {
  const viewer = await getViewer();
  if (!viewer) return "signedOut";
  if (viewer.borrowed) return "stored";
  return await withFamily(viewer.familyId, (tx) => rememberStandalone(tx, viewer)) ? "changed" : "stored";
}

/** "I added it" in the home-screen guide. Signed out, there is no one to remember it for. */
export async function rememberAdded(actingAs: string | null): Promise<boolean> {
  const viewer = await getViewer();
  if (!viewer || viewer.borrowed || viewer.actingAs !== actingAs) return false;
  await withFamily(viewer.familyId, (tx) => rememberHomeScreenAdded(tx, viewer, new Date()));
  return true;
}

/** The cross on Home's "Finish setting up" card (true), or its Undo (false). */
export async function hideSetup(actingAs: string, hidden: boolean): Promise<void> {
  const viewer = await getViewer();
  if (!viewer || viewer.borrowed || viewer.actingAs !== actingAs) return;
  await withFamily(viewer.familyId, (tx) => closeSetup(tx, viewer, hidden === true ? new Date() : null));
}
