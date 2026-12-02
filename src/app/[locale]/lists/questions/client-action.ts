"use client";

import {unstable_rethrow} from "next/navigation";

export async function runQuestionAction<T>(action: () => Promise<T>): Promise<T | {error: "unavailable"}> {
  try {
    return await action();
  } catch (error) {
    unstable_rethrow(error);
    return {error: "unavailable"};
  }
}
