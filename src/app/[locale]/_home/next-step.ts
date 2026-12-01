/** See README.md#wishlists-and-gifts for Home's card eligibility and priority. */
export type HomeNextStep = "pinReset" | "question" | "keys" | "list" | "notice" | "install";

export function homeNextStep({pinResets, questions, unsentKeys = 0, listEmpty, unread}: {
  pinResets: number; questions: number; unsentKeys?: number; listEmpty: boolean; unread: number;
}): HomeNextStep {
  if (pinResets > 0) return "pinReset";
  if (questions > 0) return "question";
  if (unsentKeys > 0) return "keys";
  if (listEmpty) return "list";
  if (unread > 0) return "notice";
  return "install";
}
