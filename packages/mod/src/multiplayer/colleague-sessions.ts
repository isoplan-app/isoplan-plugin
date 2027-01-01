// This computer's own record (session-record.ts) of the sessions it opened as a colleague's in a
// multiplayer session (isoplan-app#530): <claude dir>/isoplan/runner/multiplayer-colleague-sessions.json,
// each written before the session opens, wherever it opens. What makes such a session different holds
// from here:
//
// - Every hooks module that registers for it is told first that it is one, so it refuses the usual ways to
//   change the code.
// - It is reported to the office it was started from alone, so another office that takes the same repo
//   never hears of it (data-layer/report-session.ts).
// - Its title is fixed, `Multiplayer with <owner>`.
//
// A copy its person made of one in Claude Code holds the same conversation, so it is recorded here too,
// before anything of it is sent (copies.ts). All of this holds after its multiplayer session ends too,
// which is why an entry stays.

import path from "node:path";
import type { MultiplayerColleagueSessionLine } from "./lines.js";
import { createSessionRecord, type SessionRecord } from "./session-record.js";

export const colleagueSessionsPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "multiplayer-colleague-sessions.json");

export interface ColleagueSession {
  /** Its session id, the bare uuid. */
  session: string;
  /** The office server it was started from, as config.json names it. */
  server: string;
  /** The name of the person whose work it looks at. */
  owner: string;
  at: string;
}

/** `add` rejects when it couldn't write the session down, and then the session mustn't open. */
export interface ColleagueSessions extends SessionRecord<ColleagueSession> {
  /** An office says that this one is a colleague's, which isn't on record when the app stopped as it joined: known from now on, and once written also after a restart. */
  officeSays(entry: ColleagueSession): void;
  /** Tells a hooks module that has registered for `session`, when it is a colleague's; call it before anything of an office's goes to it. */
  tell(session: string, hooks: { send(line: MultiplayerColleagueSessionLine): void } | null | undefined): void;
}

/** A colleague's session's title, on the floor and in Claude Code: nothing it does changes it. */
export const colleagueTitle = (owner: string) => `Multiplayer with ${owner}`;

/** What its report is told of it (data-layer/report-session.ts): the one office it goes to, and that title. */
export const reportedAs = ({ server, owner }: ColleagueSession) => ({ server, title: colleagueTitle(owner) });

const isEntry = (v: unknown): v is ColleagueSession => {
  const s = v as ColleagueSession | null;
  return !!s && typeof s === "object" && typeof s.session === "string" && typeof s.server === "string" && typeof s.owner === "string";
};

/** `onlyReads`: in a script beside the runner, which keeps the record. */
export function createColleagueSessions({ file, onlyReads, log }: { file: string; onlyReads?: true; log: (text: string) => void }): ColleagueSessions {
  const record = createSessionRecord({ file, about: "The sessions Isoplan opened here as a colleague's in a multiplayer session, and their copies. Written by Isoplan's runner.", isEntry, whose: "the colleague's", ...(onlyReads && { onlyReads }), log });
  // Those not on disk yet, which count at once.
  const unwritten = new Map<string, ColleagueSession>();
  const get = (session: string) => record.get(session) ?? unwritten.get(session) ?? null;
  return {
    ...record,
    get,
    any: () => unwritten.size > 0 || record.any(),
    officeSays(entry) {
      if (get(entry.session)) return;
      unwritten.set(entry.session, entry);
      // One that couldn't be written stays known until the runner stops.
      record.add(entry).then(
        () => void unwritten.delete(entry.session),
        (err: Error) => log(`couldn't write down that ${entry.session} is a colleague's: ${err.message}`),
      );
    },
    tell(session, hooks) {
      const s = get(session);
      if (s) hooks?.send({ type: "multiplayer-colleague-session", owner: s.owner });
    },
  };
}
