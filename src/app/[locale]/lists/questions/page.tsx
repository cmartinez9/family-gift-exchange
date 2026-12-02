import {after} from "next/server";
import {getLocale, getTranslations} from "next-intl/server";
import {requireViewer} from "@/server/auth";
import {retryWaitingAnswers} from "@/server/lists/question-rewrites";
import {getQuestionBoard} from "@/server/lists/questions";
import {deliverPendingPushForFamily} from "@/server/messages/delivery";
import {QuestionBoardScreen} from "./board";

export async function generateMetadata() {
  const [t, home] = await Promise.all([getTranslations("questions"), getTranslations("home")]);
  return {title: `${t("title")} · ${home("title")}`};
}

/**
 * Questions in the family: every question on everyone's list, grouped by person, in the reader's language.
 * Questions on your own list wait at the top in a gold card to answer. Nobody sees who asked.
 */
export default async function QuestionBoardPage({searchParams}: {searchParams: Promise<{ask?: string}>}) {
  const viewer = await requireViewer();
  const {ask} = await searchParams;
  const language = (await getLocale()) === "es" ? "es" : "en";
  const board = await getQuestionBoard(viewer, language);
  // an answer that could not be translated when sent is tried again, and notices that came due go out
  after(async () => {
    await retryWaitingAnswers(viewer.familyId).catch((error: unknown) => {
      console.error("Answer retry failed", error instanceof Error ? error.name : "Unknown error");
    });
    await deliverPendingPushForFamily(viewer.familyId);
  });
  const askFor = board.askable.find(({id}) => id === ask?.toLowerCase())?.id;
  return <QuestionBoardScreen board={board} askFor={askFor} />;
}
