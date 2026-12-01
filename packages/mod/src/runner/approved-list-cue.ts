// A repo an admin adds on the floor reaches this computer's sessions in seconds, not at the office's
// list's next refresh (`approvedRefreshMinutes`, src/data-layer/approved.ts). Saving an office's
// repos makes its server send every runner that drives sessions its `drive-policy` again, and every
// runner with expert instances its `expert-directory` when that changed (isoplan-app's serveRepos).
// Neither says the list changed, but either may follow a save, so the runner takes either as the cue
// to ask that office for its list at once: a list that didn't change costs a 304. Both also come
// with each new connection's hello, which asks once more for the same 304.
//
// The list the runner keeps is the one every session it reports shares (shared-offices.ts), and a
// session waiting for its repo to be taken passes again as soon as that list changes
// (report-session.ts), so a session already open in the added repo shows on the floor within a
// second or two of the save. A computer whose runner has no link to the office gets no cue, and
// takes the list at its next refresh, as before.

import type { Approved } from "../data-layer/approved.js";

/** Asks `approved`'s office for its list now when `message` may follow a save of its repos. */
export function askOnOfficeSave(message: { type: string }, approved: Pick<Approved, "ask">): void {
  if (message.type === "drive-policy" || message.type === "expert-directory") void approved.ask();
}
