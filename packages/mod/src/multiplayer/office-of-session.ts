// Which office a session is for, once a colleague joined it or it was opened as a colleague's
// (isoplan-app#530): what it says goes to the office of its multiplayer session alone, whether the
// session sends it (data-layer/report-session.ts) or an office asks this computer for it, a question or a
// handover's brief, which a fork of the whole conversation writes (runner/main.ts isReported).
//
// While a record can't be read, or was found damaged, nobody can tell which sessions it held. On a
// computer with one office that changes nothing; with more, no office is sent what a session says then,
// unless it is known to be that office's. The same goes, with one office too, for a fork that may be of a
// private session, while it isn't known of which it is one (forks.ts).

import type { ColleagueSessions } from "./colleague-sessions.js";
import type { OwnerSessions } from "./owner-sessions.js";
import { wordsStayFrom } from "./without-words.js";

export interface OfficeOfSession {
  /** The offices whose colleague joined the session, or the one it was opened from as a colleague's: none when that can't be told now, null for any other session. */
  wordsOnlyFor(session: string): readonly string[] | null;
  /**
   * Whether the office at `server` may have a question or a brief answered from the session: `no`, as for
   * a session it isn't told of; `any time`, however long ago it was active, for the office a colleague
   * joined it in, which decides who may ask: that colleague until it is over, and whoever took a handover
   * of it; `while recent`, for every other session.
   */
  mayAsk(session: string, server: string): "no" | "any time" | "while recent";
}

/** `offices`: how many this computer reports to. `mayBeACopy`: whether a session may be a copy of a private one, for all that is known. */
export function createOfficeOfSession({ colleagues, owners, offices, mayBeACopy = () => false }: { colleagues: Pick<ColleagueSessions, "get" | "isWhole">; owners: Pick<OwnerSessions, "servers" | "isWhole">; offices: number; mayBeACopy?: (session: string) => boolean }): OfficeOfSession {
  const wordsOnlyFor = (session: string) => {
    const colleague = colleagues.get(session);
    if (colleague) return [colleague.server];
    return owners.servers(session) ?? (mayBeACopy(session) || (offices > 1 && !(owners.isWhole() && colleagues.isWhole())) ? [] : null);
  };
  return {
    wordsOnlyFor,
    mayAsk(session, server) {
      const colleague = colleagues.get(session);
      if (colleague) return colleague.server === server ? "while recent" : "no";
      const only = wordsOnlyFor(session);
      if (only === null) return "while recent";
      return wordsStayFrom(only, server) ? "no" : "any time";
    },
  };
}
