"use server";

import {requireViewer} from "@/server/auth";
import {answerListQuestion, checkListQuestion} from "@/server/lists/question-rewrites";
import {postListQuestion, QuestionError, removeListQuestion, restoreListQuestion} from "@/server/lists/questions";
import {
  done, errorKey, language, refresh, type AnswerResult, type CheckResult, type PostResult,
} from "./results";

/** Rewrites the question on this server and shows how it will read. Nothing is stored. */
export async function checkQuestion(ownerId: string, text: string): Promise<CheckResult> {
  const viewer = await requireViewer();
  if (!ownerId) return {error: "pickPerson"};
  try {
    return {checked: await checkListQuestion(viewer, ownerId, text, await language())};
  } catch (error) {
    if (error instanceof QuestionError && error.code === "untranslatable") return {failed: true};
    return {error: errorKey(error)};
  }
}

export async function postQuestion(ownerId: string, draft: string): Promise<PostResult> {
  const viewer = await requireViewer();
  try {
    await postListQuestion(viewer, ownerId, draft);
  } catch (error) {
    return {error: errorKey(error)};
  }
  await refresh();
  return {posted: true};
}

export async function answerQuestion(questionId: string, text: string): Promise<AnswerResult> {
  const viewer = await requireViewer();
  try {
    const result = await answerListQuestion(viewer, questionId, text, await language());
    await refresh();
    return result;
  } catch (error) {
    return {error: errorKey(error)};
  }
}

export async function removeQuestion(questionId: string) {
  const viewer = await requireViewer();
  return done(() => removeListQuestion(viewer, questionId));
}

export async function restoreQuestion(questionId: string) {
  const viewer = await requireViewer();
  return done(() => restoreListQuestion(viewer, questionId));
}

