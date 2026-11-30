import {and, eq, isNull} from "drizzle-orm";
import {getLocale, getTranslations} from "next-intl/server";
import {notFound} from "next/navigation";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {appOrigin} from "@/server/auth/request";
import {withFamily} from "@/server/db/client";
import {people} from "@/server/db/schema";
import {DrawError, listExchanges} from "@/server/draw";
import {groupChatMessages} from "@/server/messages/group-chat";
import type {Language} from "@/server/messages/templates";
import {ShareMessage} from "./share-message";

/** The message that fits the season: the draw's news once names are drawn, otherwise the wishlist nudge. */
async function seasonTopic(viewer: Awaited<ReturnType<typeof requireViewer>>) {
  try {
    const exchanges = await listExchanges(viewer);
    return exchanges.some(({status}) => status === "drawn" || status === "locked") ? "draw" : "wishlists";
  } catch (error) {
    if (error instanceof DrawError) return "wishlists";
    throw error;
  }
}

/**
 * The languages to write the message in: just the organizer's own while the family reads one language,
 * otherwise every language the family reads, the organizer's own first.
 */
async function familyLanguages(familyId: string, own: Language): Promise<Language[]> {
  const rows = await withFamily(familyId, (tx) => tx.selectDistinct({language: people.language}).from(people)
    .where(and(eq(people.familyId, familyId), isNull(people.removedAt))));
  const read = (["en", "es"] as const).filter((language) => rows.some((row) => row.language === language));
  if (read.length < 2) return [own];
  return [own, ...read.filter((language) => language !== own)];
}

export default async function GroupChatPage() {
  const viewer = await requireViewer();
  if (!viewer.isOrganizer || viewer.personId !== viewer.actingAs) notFound();
  const locale: Language = await getLocale() === "es" ? "es" : "en";
  const [t, ui, topic, languages] = await Promise.all([
    getTranslations("notify.groupChat"), getTranslations("ui"), seasonTopic(viewer), familyLanguages(viewer.familyId, locale),
  ]);
  const versions = languages.map((language) => ({
    language, label: t(`language.${language}`), copy: t(`copyIn.${language}`),
    texts: groupChatMessages(language, appOrigin().href, viewer.familyId),
  }));
  const messages = versions[0].texts.map(({id}) => ({
    id, chip: t(`chip.${id}`),
    versions: versions.map(({language, label, copy, texts}) => {
      const {text, topic: title} = texts.find((message) => message.id === id)!;
      return {language, label, copy, text, topic: title};
    }),
  }));

  return (
    <Screen back="/family" name={t("heading")}>
      <BackRow href="/family" parent={t("parent")} backLabel={ui("back")} />
      <PageTitle title={t("heading")} lead={languages.length > 1 ? `${t("lead")} ${t("languagesLead")}` : t("lead")} />
      <ShareMessage messages={messages} initial={topic} />
    </Screen>
  );
}
