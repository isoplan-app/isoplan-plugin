// Which sessions of a coding agent their person left for another one in the same window: with /new, /clear or
// /resume in Codex, which keeps the one that was left loaded for as long as the window is open, and says
// nothing of it. What shows it is their footers: the left one's is read no more, and the other's begins to be
// read in its place, within a second or so.
//
// The same is seen while a side chat is open beside a session (Codex's /side), which is still on the screen.
// So it is told only with the other's first prompt, as the agent then says what kind of session it is: a side
// chat is a fork. A session that is read again, since its person went back to it, isn't left.

import type { Config } from "../data-layer/config.js";

type Times = Pick<Config, "footerSilentSeconds" | "sameWindowSeconds">;

/** What SessionStart says of a session that takes the place of the one on the screen. */
const TAKES_ITS_PLACE = new Set(["startup", "clear", "resume"]);

// A session is forgotten once it hasn't been on a screen for this long.
const FORGET_MS = 24 * 3600_000;

export interface LeftForAnother {
  /** The session's footer was read at `at`. */
  read(session: string, at: number, times: Times): void;
  /** The session began, as its first prompt says: `source` of its SessionStart. */
  began(session: string, source: string): void;
  /** Whether the session was left for another one, and isn't shown now. */
  isLeft(session: string, times: Times): boolean;
  /** The session that this one took the place of, the last time it did; null when none is known. */
  tookPlaceOf(session: string, times: Times): string | null;
  /** How long, in ms, until that is known of every session that began; 0 once it is. */
  undecidedFor(times: Times): number;
}

interface Shown {
  /** The first and the last read since it came on the screen. */
  since: number;
  readAt: number;
  isLeft: boolean;
}

export function createLeftForAnother({ now = Date.now }: { now?: () => number } = {}): LeftForAnother {
  const sessions = new Map<string, Shown>();
  /** Those that began, whose footer was read before. */
  const begun = new Set<string>();
  /** The one that was left for each. */
  const placeOf = new Map<string, string>();

  function look({ footerSilentSeconds, sameWindowSeconds }: Times): void {
    for (const session of begun) {
      const { since } = sessions.get(session)!;
      // By then any other that is still on a screen has been read again.
      if (now() - since < footerSilentSeconds * 1000) continue;
      begun.delete(session);
      const before = [...sessions].filter(([id, s]) => id !== session && s.readAt <= since && s.readAt >= since - sameWindowSeconds * 1000);
      const [last] = before.sort(([, a], [, b]) => b.readAt - a.readAt);
      if (!last) continue;
      last[1].isLeft = true;
      placeOf.set(session, last[0]);
    }
  }

  return {
    read(session, at, { footerSilentSeconds }) {
      const shown = sessions.get(session);
      if (!shown) return void sessions.set(session, { since: at, readAt: at, isLeft: false });
      if (at <= shown.readAt) return;
      if (at - shown.readAt > footerSilentSeconds * 1000) shown.since = at;
      Object.assign(shown, { readAt: at, isLeft: false });
    },
    began(session, source) {
      for (const [id, { readAt }] of sessions) if (now() - readAt > FORGET_MS && id !== session && !begun.has(id)) (sessions.delete(id), placeOf.delete(id));
      if (TAKES_ITS_PLACE.has(source) && sessions.has(session)) begun.add(session);
    },
    isLeft(session, times) {
      look(times);
      return sessions.get(session)?.isLeft ?? false;
    },
    tookPlaceOf(session, times) {
      look(times);
      return placeOf.get(session) ?? null;
    },
    undecidedFor(times) {
      look(times);
      return begun.size ? Math.max(100, ...[...begun].map((session) => sessions.get(session)!.since + times.footerSilentSeconds * 1000 - now())) : 0;
    },
  };
}
