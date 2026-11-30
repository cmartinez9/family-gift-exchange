/** Home's one gold card, in priority order: someone locked out, a question for you, your list, a notice, the install card. */
export type HomeNextStep = "pinReset" | "question" | "list" | "notice" | "install";

export function homeNextStep({pinResets, questions, listEmpty, unread}: {
  pinResets: number; questions: number; listEmpty: boolean; unread: number;
}): HomeNextStep {
  if (pinResets > 0) return "pinReset";
  if (questions > 0) return "question";
  if (listEmpty) return "list";
  if (unread > 0) return "notice";
  return "install";
}
