// One Reporting from two, for the rest of the runner: Claude Code's sessions, found by their
// transcripts (reporting.ts), and those of the coding agents whose hooks tell of them
// (hook-fed-reporting.ts). Session ids are bare in both, and no two agents make the same one.

import type { Reporting } from "./reporting.js";

/** `isHookFed` says which a session is: by the agent its connection named, or what is known of it. */
export const joinReporting = (claudeCode: Reporting, hookFed: Reporting, isHookFed: (sessionId: string) => boolean): Reporting => {
  const of = (sessionId: string) => (isHookFed(sessionId) ? hookFed : claudeCode);
  return {
    heldOff: (id) => of(id).heldOff(id),
    reporting: () => [...claudeCode.reporting(), ...hookFed.reporting()],
    sessions: () => [...claudeCode.sessions(), ...hookFed.sessions()],
    end: (id, why, remove) => of(id).end(id, why, remove),
    look: async () => void (await Promise.all([claudeCode.look(), hookFed.look()])),
    rehook: (id) => of(id).rehook(id),
    stop: async () => void (await Promise.all([claudeCode.stop(), hookFed.stop()])),
  };
};
