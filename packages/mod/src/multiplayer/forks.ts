// The forks of a session whose coding agent tells of itself through hooks, Codex's (isoplan-app#490): each
// holds the whole conversation of what it was made from, so a fork of a private one is recorded as a copy
// of it (copies.ts) as it starts, before its agent's first call and before anything of it is sent. Claude
// Code's copies are found in their transcripts instead (data-layer/claude-code.ts).
//
// Which sessions a fork was made from comes with its start (codex/interface/origin.ts), and can't always
// be read. On a computer where no session was ever in a multiplayer session that changes nothing. On any
// other, such a fork may be a copy of that session: nothing of it is sent, it isn't handed over and no
// question is answered from it, until it is known what it is a copy of, which is asked again now and then.
// That is for forks alone: a session that doesn't say it is one is an ordinary one.

import type { AgentSessions } from "../data-layer/agent-events/sessions.js";
import type { ForkedFrom } from "../data-layer/agent-events/event.js";
import type { ColleagueSession, ColleagueSessions } from "./colleague-sessions.js";
import { MayBeACopy, recordCopy } from "./copies.js";
import type { OwnerSessions } from "./owner-sessions.js";

export interface ForksOptions {
  sessions: Pick<AgentSessions, "state" | "keepOrigin">;
  colleagues: ColleagueSessions;
  owners: OwnerSessions;
  /** Asks the agent again what a fork was made from, by its bare id. */
  originOf(session: string): Promise<ForkedFrom | null>;
  /** How long after one try the next may be. */
  retryMs?: number;
  log(text: string): void;
}

export interface Forks {
  /** The session started: a fork of a private one is on the record once this resolves. Never fails. */
  began(session: string): Promise<void>;
  /** The entry the session has as a copy of a colleague's, or null. Rejects while nothing of it may be sent: it couldn't be written down, or it isn't known what it is a copy of. */
  copied(session: string): Promise<ColleagueSession | null>;
  /** Whether it is a fork that may be of a private session, for all that is known. */
  mayBeACopy(session: string): boolean;
}

const RETRY_MS = 60_000;

export function createForks({ sessions, colleagues, owners, originOf, retryMs = RETRY_MS, log }: ForksOptions): Forks {
  const triedAt = new Map<string, number>();
  const origin = (session: string) => sessions.state(session)?.forkedFrom;
  const record = async (session: string) => recordCopy(session, origin(session)?.sessions ?? [], { colleagues, owners });
  const isAnyPrivate = () => colleagues.any() || owners.any() || !colleagues.isWhole() || !owners.isWhole();

  // Of one whose copy couldn't be written down the origin is known, and it is a copy all the same.
  const isUnrecorded = (session: string) => !colleagues.get(session) && !!origin(session)?.sessions.some((from) => colleagues.get(from));
  const mayBeACopy = (session: string) => isUnrecorded(session) || (origin(session)?.isAll === false && !colleagues.get(session) && !owners.servers(session) && isAnyPrivate());

  async function askAgain(session: string): Promise<void> {
    if (Date.now() - (triedAt.get(session) ?? 0) < retryMs) return;
    triedAt.set(session, Date.now());
    const now = await originOf(session).catch(() => null);
    if (now) await sessions.keepOrigin(session, now);
  }

  return {
    mayBeACopy,
    async began(session) {
      try {
        await record(session);
        if (mayBeACopy(session)) log(`session ${session} is a copy of another, and it isn't known of which, so nothing of it is sent until it is: it may hold a colleague's conversation`);
      } catch (err) {
        log(`session ${session} is a copy of a colleague's in a multiplayer session, and that couldn't be written down, so nothing of it is sent: ${(err as Error).message}`);
      }
    },
    async copied(session) {
      const copy = await record(session);
      if (copy || !mayBeACopy(session)) return copy;
      await askAgain(session);
      const found = await record(session);
      if (!found && mayBeACopy(session)) throw new MayBeACopy();
      return found;
    },
  };
}
