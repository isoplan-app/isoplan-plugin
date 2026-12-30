// What everything about conflicts on this computer shares (isoplan-app#490), and what belongs to one of
// its sessions.

import type { AsCompared } from "./as-compared.js";
import type { Comparisons } from "./compare.js";
import type { EditedHere } from "./edited-here.js";
import type { NotesForAgents } from "./notes-for-agents.js";
import type { OpenConflicts } from "./open-conflicts.js";
import type { Pattern } from "../runner/scan.js";
import type { Telling } from "./telling.js";

export interface ConflictsHere {
  comparisons: Comparisons;
  edited: EditedHere;
  notes: NotesForAgents;
  /** The secret patterns; null when they can't be read, so nothing is sealed. */
  patterns(): Promise<Pattern[] | null>;
  /** How long an agent's note waits for the comparison, from when its edit is in the file. */
  compareMs(): number;
  /** For this computer's log: never a word or a line either side wrote. */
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

/** The longest an edit's call waits to be written, for its person to allow it, say. The office waits five minutes for a comparison. */
export const WRITE_MS = 4 * 60 * 1000;
/** How many times more a file is read when it changes while it is compared. */
export const READ_AGAIN = 4;
