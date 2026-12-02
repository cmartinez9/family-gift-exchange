/**
 * When the app counts as on someone's home screen. Safari cannot tell whether a page was added, so the one rule
 * lives here, for Home's "Finish setting up" card and the guide sheet alike:
 *
 * - running from the icon, or a sign-in from the icon remembered on the server, always counts;
 * - "I added it" in the guide sheet (`HomeScreenSheet`) counts too; the sheet then shows "Now open the gift",
 *   so the sign-in from the icon (the backstop) comes next.
 */
export function homeScreenDone({said, iconSignIn, standalone = false}: {
  /** "I added it" was chosen, on any phone. */
  said: boolean;
  /** A sign-in from the icon is remembered for this person. */
  iconSignIn: boolean;
  /** This page is running from the icon right now. */
  standalone?: boolean;
}): boolean {
  return standalone || iconSignIn || said;
}
