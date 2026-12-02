/** See README.md#wishlists-and-gifts for Home's card eligibility and priority. */
export type HomeNextStep = "pinReset" | "question" | "keys" | "setup" | "list" | "notice" | null;

/**
 * `setup` is the "Finish setting up" card (list, sizes, home screen) while it has something left and was not put
 * away: it takes the list card's place, so it also stands in for the empty-list card.
 */
export function homeNextStep({pinResets, questions, unsentKeys = 0, setup = false, listEmpty, unread}: {
  pinResets: number; questions: number; unsentKeys?: number; setup?: boolean; listEmpty: boolean; unread: number;
}): HomeNextStep {
  if (pinResets > 0) return "pinReset";
  if (questions > 0) return "question";
  if (unsentKeys > 0) return "keys";
  if (setup) return "setup";
  if (listEmpty) return "list";
  if (unread > 0) return "notice";
  return null;
}
