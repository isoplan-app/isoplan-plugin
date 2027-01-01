// A session that an agent starts for a task (isoplan-app#253) begins with what that agent wrote, and hears
// more from it as it works. In a multiplayer session, on either side, that can repeat the other person. So it
// is on this computer's record of those a colleague joined (owner-sessions.ts), for good: from its start, or
// from when a colleague joins its lead. The office server does the same (its multiplayer-privacy.ts).

import { bareId } from "@isoplan/protocol/session-id";
import type { ProcessRecord } from "../runner/registry.js";
import type { OwnerSessions } from "./owner-sessions.js";

export interface TaskSessions {
  /** `session` is about to open for a task of `lead`'s, both by the office's ids. */
  starts(session: string, lead: string): void;
  /** A colleague is in `lead`, by its bare id, as the office at `server` says. */
  joined(lead: string, server: string): void;
}

/** `records`: what the runner started on this computer. */
export function createTaskSessions({ owners, colleagues, records }: { owners: Pick<OwnerSessions, "live" | "servers">; colleagues: { get(session: string): { server: string } | null }; records: () => readonly Pick<ProcessRecord, "session" | "driven">[] }): TaskSessions {
  const joined = (lead: string, server: string) => {
    for (const { session, driven } of records()) {
      if (!driven?.lead || bareId(driven.lead) !== lead) continue;
      owners.live(bareId(session), [server]);
      joined(bareId(session), server);
    }
  };
  return {
    starts(session, lead) {
      const colleague = colleagues.get(bareId(lead));
      const servers = colleague ? [colleague.server] : owners.servers(bareId(lead));
      if (servers) owners.live(bareId(session), servers);
    },
    joined,
  };
}
