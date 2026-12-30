// What everything about conflicts on this computer shares (isoplan-app#490), and what belongs to one of
// its sessions.

import type { AsCompared } from "./as-compared.js";
import type { Comparisons } from "./compare.js";
import type { ConflictKeys } from "./conflict-keys.js";
import type { EditedHere } from "./edited-here.js";
import type { KeptConflicts, Whose } from "./kept-conflicts.js";
import type { NotesForAgents } from "./notes-for-agents.js";
import type { OpenConflicts } from "./open-conflicts.js";
import type { Pattern } from "../runner/scan.js";
import type { About, Telling } from "./telling.js";

export interface ConflictsHere {
  comparisons: Comparisons;
  edited: EditedHere;
  notes: NotesForAgents;
  /** What is on this computer's disk of the open ones. */
  kept: KeptConflicts;
  /** What they are sealed with. */
  keys: ConflictKeys;
  /** The secret patterns; null when they can't be read, so nothing is sealed. */
  patterns(): Promise<Pattern[] | null>;
  /** How long an agent's note waits for the comparison, from when its edit is in the file. */
  compareMs(): number;
  /** Whether what the agent of this session writes may not leave it (words-that-stay.ts). */
  wordsStay(session: string): boolean;
  /** For this computer's log: never a word or a line either side wrote, nor a key. */
  log(text: string): void;
}

export interface SessionConflicts {
  /** Its id, as an office has it. */
  session: string;
  open: OpenConflicts;
  compared: AsCompared;
  telling: Telling;
  /** Whether it is connected to this office now. */
  isConnected(server: string): boolean;
}

/** A conflict as this session has it. */
export const whose = ({ session }: Pick<SessionConflicts, "session">, { server, id }: About): Whose => ({ server, session, id });

/** The longest an edit's call waits to be written, for its person to allow it, say. The office waits five minutes for a comparison. */
export const WRITE_MS = 4 * 60 * 1000;
/** How many times more a file is read when it changes while it is compared. */
export const READ_AGAIN = 4;
