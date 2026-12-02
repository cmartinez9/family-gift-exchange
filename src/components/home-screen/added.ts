/**
 * Safari cannot tell whether a page was added, so trust "I added it" from onboarding or the guide sheet;
 * a sign-in from the icon is the backstop. Keep the completion rule here so Home's server and client agree.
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
