import {getLocale, getTranslations} from "next-intl/server";
import {Card, OnlyYou, Rows} from "@/components/ui/card";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {listAskedQuestions} from "@/server/lists/questions";
import {TakeBack} from "./take-back";

export async function generateMetadata() {
  const [t, home] = await Promise.all([getTranslations("questions"), getTranslations("home")]);
  return {title: `${t("askedTitle")} · ${home("title")}`};
}

/**
 * Questions you asked: the only place that says which questions are yours, on a pine card, reached from your
 * account. Each can be taken back until it is answered.
 */
export default async function AskedQuestionsPage() {
  const viewer = await requireViewer();
  const language = (await getLocale()) === "es" ? "es" : "en";
  const [asked, t, ui, you] = await Promise.all([
    listAskedQuestions(viewer, language), getTranslations("questions"), getTranslations("ui"), getTranslations("getIn.you"),
  ]);
  return (
    <Screen back="/account" name={t("askedTitle")}>
      <BackRow href="/account" parent={you("label")} backLabel={ui("back")} />
      <PageTitle title={t("askedTitle")} lead={asked.length ? t("askedLead") : t("askedNone")} />
      <KnitIn className="px-edge pt-5 pb-8">
        <Card tone="mine" className="flex flex-col gap-1 py-2">
          {asked.length > 0 && (
            <Rows as="ul">
              {asked.map((question) => (
                <li key={question.id} className="flex flex-col gap-1 py-3.5">
                  <p className="text-body text-[var(--fg-muted)]">{t("onList", {name: question.ownerName})}</p>
                  <h2 className="text-row-title break-words">{question.text}</h2>
                  {question.answer === null ? (
                    <>
                      <p className="text-body text-[var(--fg-muted)]">{t("waitingFor", {name: question.ownerName})}</p>
                      {question.canTakeBack && <TakeBack questionId={question.id} label={t("takeBack")} name={t("takeBackNamed", {name: question.ownerName})} />}
                    </>
                  ) : (
                    <p className="text-body break-words text-[var(--fg-muted)]">
                      {t("answeredBy", {name: question.ownerName, answer: question.answer})}
                    </p>
                  )}
                </li>
              ))}
            </Rows>
          )}
          <OnlyYou className="py-3">{t("askedSub")}</OnlyYou>
        </Card>
      </KnitIn>
    </Screen>
  );
}
