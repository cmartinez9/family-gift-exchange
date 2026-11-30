/** Home's one gold card, in priority order: someone locked out, a question for you, keys still to send, your list, a notice, the install card. */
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
