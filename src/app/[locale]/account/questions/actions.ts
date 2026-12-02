"use server";

import {requireViewer} from "@/server/auth";
import {takeBackListQuestion} from "@/server/lists/questions";
import {done} from "../../lists/questions/results";

export async function takeBackQuestion(questionId: string) {
  const viewer = await requireViewer();
  return done(() => takeBackListQuestion(viewer, questionId));
}
