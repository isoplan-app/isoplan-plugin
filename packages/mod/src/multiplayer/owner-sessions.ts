// This computer's own record (session-record.ts) of its person's sessions a colleague joined, from the
// first time an office said so (isoplan-app#530): <claude dir>/isoplan/runner/multiplayer-owner-sessions.json,
// with the offices that said it. From then on the owner's agent repeats what the colleague said, and
// only that office knows whose words those are, so what the session says goes to it alone: every other
// office that takes the repo gets its facts without words (without-words.ts), for good, a copy of the
// session included (copies.ts). In the rare session made multiplayer in two offices, each one's
// colleague's words would reach the other, so then neither gets any.

import path from "node:path";
import { createSessionRecord } from "./session-record.js";

export const ownerSessionsPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "multiplayer-owner-sessions.json");

interface OwnerSession {
  /** Its session id, the bare uuid. */
  session: string;
  /** The office servers it was live in a multiplayer session of, as config.json names them. */
  servers: string[];
  at: string;
}

export interface OwnerSessions {
  /** Reads the file, before anything asks for a session. */
  load(): Promise<void>;
  /** A colleague is in `session`, as each of `servers` says, or it is a copy of one: known from now on, and once written also after a restart. */
  live(session: string, servers: readonly string[]): void;
  /** The offices whose multiplayer session it was in, or null when no colleague ever joined it. */
  servers(session: string): readonly string[] | null;
  /** Whether a colleague ever joined any. */
  any(): boolean;
  /** Whether no colleague joined a session that `servers` says null for (session-record.ts). */
  isWhole(): boolean;
}

const isEntry = (v: unknown): v is OwnerSession => {
  const s = v as OwnerSession | null;
  return !!s && typeof s === "object" && typeof s.session === "string" && Array.isArray(s.servers) && s.servers.every((x) => typeof x === "string");
};

/** `onlyReads`: in a script beside the runner, which keeps the record. */
export function createOwnerSessions({ file, onlyReads, log }: { file: string; onlyReads?: true; log: (text: string) => void }): OwnerSessions {
  const record = createSessionRecord({ file, about: "Your sessions on this computer that a colleague joined, and their copies. Written by Isoplan's runner.", isEntry, whose: "the joined", ...(onlyReads && { onlyReads }), log });
  // Those not on disk yet, which count at once.
  const unwritten = new Map<string, readonly string[]>();
  const servers = (session: string) => {
    const [now, written] = [unwritten.get(session), record.get(session)?.servers];
    return now && written ? [...new Set([...written, ...now])] : (now ?? written ?? null);
  };
  return {
    load: record.load,
    servers,
    any: () => unwritten.size > 0 || record.any(),
    isWhole: record.isWhole,
    live(session, more) {
      const all = [...new Set([...(servers(session) ?? []), ...more])];
      if (all.length === record.get(session)?.servers.length) return;
      unwritten.set(session, all);
      // One that couldn't be written stays known until the runner stops, and is tried again as the office says it again.
      record.add({ session, servers: all, at: new Date().toISOString() }).then(
        () => void (unwritten.get(session) === all && unwritten.delete(session)),
        (err: Error) => log(`couldn't write down that ${session} is multiplayer: ${err.message}`),
      );
    },
  };
}
