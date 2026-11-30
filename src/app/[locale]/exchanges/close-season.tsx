import {getFormatter, getTranslations} from "next-intl/server";
import {beforeGiftDay} from "@/server/messages/calendar";
import {CloseSeasonSheet} from "./close-season-sheet";
import {closeSeason} from "./season-actions";

/**
 * Closing the season cannot be undone and changes it for everyone, so it asks in a sheet. Before gift day
 * the sheet first says when gift day is and asks to close anyway. Once closed, the organizer lands on the
 * season's wrap.
 */
export async function CloseSeason({exchangeId, name, giftDay}: {exchangeId: string; name: string; giftDay: string | null}) {
  const [t, draw, ui, format] = await Promise.all([
    getTranslations("season"), getTranslations("draw"), getTranslations("ui"), getFormatter(),
  ]);
  const early = giftDay && beforeGiftDay(giftDay)
    ? t("early", {date: format.dateTime(new Date(`${giftDay}T00:00:00Z`), {month: "long", day: "numeric", timeZone: "UTC"})})
    : undefined;
  return (
    <CloseSeasonSheet action={closeSeason.bind(null, exchangeId)} labels={{
      open: draw("close"), title: t("closeTitle", {name}), close: ui("close"), lists: t("closeLists"),
      sealed: t("closeSealed"), marks: t("closeMarks"), confirm: t("closeConfirm", {name}), notYet: t("notYet"),
      ...(early ? {early, earlyLead: t("earlyLead"), closeAnyway: t("closeAnyway")} : {}),
    }} />
  );
}
