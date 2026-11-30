import {getTranslations} from "next-intl/server";
import {cache} from "react";
import {ModeBanner, modeActionClass} from "@/components/ui/mode-banner";
import {getViewer} from "@/server/auth";
import {activePerson} from "@/server/auth/access";
import {withFamily} from "@/server/db/client";
import {stopHelping} from "./actions";

/** Who is looking, read once for everything the shared layout shows. */
export const layoutViewer = cache(getViewer);

/** Whose back trail this is: the person signed in on the phone and the one they act for (see back-trail). */
export async function trailScope() {
  try {
    const viewer = await layoutViewer();
    return viewer ? `${viewer.personId}|${viewer.actingAs}` : "";
  } catch {
    return "";
  }
}

/**
 * "You're helping Tito": the one ink banner under the status bar on every screen while you act for someone
 * you help, with Done to go back to being yourself. Nothing shows otherwise.
 */
export async function HelpingBanner() {
  const viewer = await layoutViewer();
  if (!viewer || viewer.actingAs === viewer.personId) return null;
  const [t, person] = await Promise.all([
    getTranslations("helping"),
    withFamily(viewer.familyId, (tx) => activePerson(tx, viewer.familyId, viewer.actingAs)),
  ]);
  if (!person) return null;
  return (
    <ModeBanner icon="user" label={t("label")} action={(
      <form action={stopHelping}>
        <button type="submit" className={modeActionClass}>{t("done")}</button>
      </form>
    )}>
      {t("banner", {name: person.displayName})}
    </ModeBanner>
  );
}
