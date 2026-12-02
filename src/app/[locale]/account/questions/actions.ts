"use server";

import {requireViewer} from "@/server/auth";
import {takeBackListQuestion} from "@/server/lists/questions";
import {done} from "../../lists/questions/results";

/** The asker takes back their own question, until it is answered. */
export async function takeBackQuestion(questionId: string) {
  const viewer = await requireViewer();
  return done(() => takeBackListQuestion(viewer, questionId));
}
