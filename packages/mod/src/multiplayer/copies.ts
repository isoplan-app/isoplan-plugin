// A session copied from one in a multiplayer session (isoplan-app#530): Claude Code makes one with
// `--resume <id> --fork-session` or /branch, under a new id, with the whole conversation in it, so it
// holds the other person's words as the original does. The data layer finds which sessions a
// transcript began as a copy of (data-layer/claude-code.ts), and asks here before it sends anything of
// it: a copy of a session on one of this computer's records goes on the same record, with the same
// office. It takes no part in the multiplayer session itself, which is the original's.

import type { ColleagueSession, ColleagueSessions } from "./colleague-sessions.js";
import type { OwnerSessions } from "./owner-sessions.js";

export interface CopiesOptions {
  colleagues: Pick<ColleagueSessions, "add" | "get">;
  owners: Pick<OwnerSessions, "live" | "servers">;
}

/**
 * `session` began as a copy of the sessions `from`, all by their bare ids: the entry it now has when
 * that makes it a colleague's, else null. Rejects when it couldn't be written down: then nothing of the
 * session may be sent.
 */
export async function recordCopy(session: string, from: readonly string[], { colleagues, owners }: CopiesOptions): Promise<ColleagueSession | null> {
  const known = colleagues.get(session);
  if (known) return known;
  const original = from.map((id) => colleagues.get(id)).find((s) => s !== null);
  if (original) {
    const copy = { ...original, session, at: new Date().toISOString() };
    await colleagues.add(copy);
    return copy;
  }
  const servers = from.flatMap((id) => owners.servers(id) ?? []);
  if (servers.length) owners.live(session, servers);
  return null;
}
