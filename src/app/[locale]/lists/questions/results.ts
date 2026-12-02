import "server-only";
import {revalidatePath} from "next/cache";
import {getLocale} from "next-intl/server";
import {ListError} from "@/server/lists/access";
import {QuestionError} from "@/server/lists/questions";

export type QuestionErrorKey = "limit" | "expired" | "notFound" | "ownList" | "pickPerson" | "answered" | "conflict" | "invalid" | "unavailable";
export type CheckResult = {checked: {text: string; draft: string}} | {failed: true} | {error: QuestionErrorKey};
export type PostResult = {posted: true} | {error: QuestionErrorKey};
export type AnswerResult = {pending: boolean} | {error: QuestionErrorKey};
export type DoneResult = {done: true} | {error: QuestionErrorKey};

export function errorKey(error: unknown): QuestionErrorKey {
  if (error instanceof QuestionError) {
    switch (error.code) {
      case "limit": return "limit";
      case "expired": return "expired";
      case "own-list": return "ownList";
      case "answered": return "answered";
      case "conflict": return "conflict";
      case "invalid": return "invalid";
      case "not-found": return "notFound";
      default: return "unavailable";
    }
  }
  if (error instanceof ListError) return error.code === "not-found" ? "notFound" : "unavailable";
  console.error("Question action failed", error instanceof Error ? error.name : "Unknown error");
  return "unavailable";
}

export async function language() {
  return (await getLocale()) === "es" ? "es" as const : "en" as const;
}

export async function refresh() {
  const locale = await getLocale();
  revalidatePath(`/${locale}/lists`, "layout");
  revalidatePath(`/${locale}/account/questions`);
  revalidatePath(`/${locale}`);
}

/** Runs a change that needs no answer, refreshing the pages that show questions. */
export async function done(work: () => Promise<void>): Promise<DoneResult> {
  try {
    await work();
  } catch (error) {
    return {error: errorKey(error)};
  }
  await refresh();
  return {done: true};
}
