// What an agent said on a conflict and no office has answered yet (isoplan-app#490): lines it proposes, or that
// it leaves the conflict to the people. It was told that this goes once the office can be reached, so it is
// on disk, sealed as it is sent, before it goes, and is sent again under the same call's id each time the
// office is back, whether the Isoplan app or the window was closed meanwhile. An agree needs none of this: an
// app that starts again sees that its file has the proposed lines (told.ts).

import type { ConflictOutcomeAnswerMessage, ConflictOutcomeMessage } from "@isoplan/protocol";
import type { ConflictsHere, SessionConflicts } from "./here.js";
import { whose } from "./here.js";
import type { Office } from "./office.js";
import type { OpenConflict } from "./open-conflicts.js";

/** Sends what the agent said, and keeps it until it is answered; null when the session's window closed first, or the conflict was over. */
export async function sayOutcome({ kept }: Pick<ConflictsHere, "kept">, mine: Pick<SessionConflicts, "session">, office: Office, conflict: OpenConflict, message: ConflictOutcomeMessage): Promise<ConflictOutcomeAnswerMessage | null> {
  const its = whose(mine, conflict);
  const { agent, path, file, with: side } = conflict;
  if (message.outcome !== "agree" && path) await kept.change(its, (before) => ({ ...its, until: Date.now(), waitHours: 0, exchanges: [], ...before, unsent: { message, agent, path, file, with: side } }));
  const answer = await office.outcome(message);
  if (answer) {
    await kept.change(its, (before) => {
      if (before?.unsent?.message.key !== message.key) return before ?? null;
      const { unsent: _, ...rest } = before;
      return rest.exchanges.length ? rest : null;
    });
  }
  return answer;
}

/** Whether what the agent said of this conflict still waits for an answer. */
export const waitsToBeSent = ({ kept }: Pick<ConflictsHere, "kept">, mine: Pick<SessionConflicts, "session">, conflict: OpenConflict): boolean => !!kept.get(whose(mine, conflict))?.unsent;

/** The conflicts of a session that its agent said something about before this app started again, which this app knows nothing else of until their office answers. */
export function unsentBefore({ kept }: Pick<ConflictsHere, "kept">, { session, open }: Pick<SessionConflicts, "session" | "open">): void {
  for (const { server, id, unsent } of kept.of(session)) {
    if (!unsent || open.get(id)) continue;
    const { message, ...of } = unsent;
    open.set({ server, id, ...of, state: "touches", round: message.outcome === "propose" ? message.round - 1 : message.round, revision: 0, noMoreRounds: false, places: null, proposed: null, unanswered: false, comparing: null, lastSaid: message });
  }
}

/** What waits for this office and isn't on its way to it already. */
export const unsentTo = ({ kept }: Pick<ConflictsHere, "kept">, { session }: Pick<SessionConflicts, "session">, office: Office): { id: string; message: ConflictOutcomeMessage }[] =>
  kept.of(session).flatMap(({ server, id, unsent }) => (unsent && server === office.server && !office.waitsFor(unsent.message) ? [{ id, message: unsent.message }] : []));
