/**
 * The one switch for a member's "Something wrong? → Get a new person" request, off for now.
 * While it is off, no screen offers the link, the sheet or the "Fixing it quietly" page, and
 * `reportPair` refuses every request, including one sent straight to the server. Matches an earlier
 * request changed stay as they are, and the "Change of plans" notices it sent stay readable.
 * The organizer's dropouts, late joiners and confirmed full redraw do not depend on it.
 * Set it to true to bring the feature back.
 */
export const NEW_PERSON_REQUESTS: boolean = false;
