// What a person's usage counts that no transcript says, recorded as it happens: the handovers this
// computer sends and takes, and the sessions driven from the floor. Nothing is recorded while the
// person has counting off (`countUsage` in config.json), and nothing here ever rejects.

import { recordDrivenSession } from "./driven-sessions.js";
import { profileDir } from "./folder.js";
import { recordHandover } from "./handovers.js";

export interface UsageRecords {
  handover(how: "sent" | "taken", id: string): Promise<void>;
  /** A session its person started from the floor, not one started for a lead's task or by Isoplan itself. */
  driven(session: string): Promise<void>;
}

export function usageRecords(claudeDir: string, settings: () => Promise<{ countUsage: boolean }>): UsageRecords {
  const folder = profileDir(claudeDir);
  const whenCounting = async (record: () => Promise<void>) => {
    if ((await settings().catch(() => null))?.countUsage) await record();
  };
  return {
    handover: (how, id) => whenCounting(() => recordHandover(folder, how, id)),
    driven: (session) => whenCounting(() => recordDrivenSession(folder, session)),
  };
}
