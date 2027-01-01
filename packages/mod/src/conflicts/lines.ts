// What the runner says of a conflict between two agents to one of the two sessions (isoplan-app#490): in
// Claude Code as JSON lines to its hooks module, and to Codex's side of a session as they are. The notes
// are whole when they come, so whoever gets one only delivers it.
//
// A conflict has at most one note waiting for the agent: a newer one takes the place of one it hasn't
// been given yet. What the agent or the person was shown is said back with a `shown` request, by the
// line's conflict and `revision`; the runner says a line again to a hooks module that starts over.

import type { ConflictMessage } from "@isoplan/protocol";
import type { Severity } from "../hooks/conflict-notice.js";
import type { BeingSettled } from "./being-settled.js";

interface Line {
  v: 1;
  /** The office it is in, by its address. */
  server: string;
  /** The conflict's id. */
  id: string;
}

/** A note for `agent`. */
export interface ConflictNoteLine extends Line {
  type: "conflict-note";
  agent: string;
  text: string;
  /** What the office is told was shown; absent when it waits for nothing. */
  revision?: number;
  /** What a turn that the note starts begins with, where people see that: a line they can read, and the note goes in beside it. Absent when it starts none. */
  starts?: string;
  /** There is nothing to do now: it waits for the agent's next tool result or its person's next prompt, and starts no turn. */
  quiet?: true;
}

/**
 * The office's note, while the app looks whether git could merge the two. It isn't given to the agent
 * yet: a `conflict-note` or `conflict-note-dropped` follows, and when the runner stops before that, this
 * is the note, as it was before the two could be compared.
 */
export interface ConflictNoteHeldLine extends Line {
  type: "conflict-note-held";
  note: ConflictMessage;
}

/** The note that is held or waits is not given any more. */
export interface ConflictNoteDroppedLine extends Line {
  type: "conflict-note-dropped";
}

/**
 * How a conflict stands, for the session's person: one line (words-for-people.ts). `resolved`: both files
 * have the same lines. `for-people`: the two people decide. `session-closed`: the same, since the other
 * session is closed. `never-answered`: the same, since nobody took or refused a proposal. `no-answer`: not
 * resolved yet.
 */
export interface ConflictNoticeLine extends Line {
  type: "conflict-notice";
  revision: number;
  how: "resolved" | "for-people" | "session-closed" | "never-answered" | "no-answer";
  /** Whose session the other is, as people read it: `Sam`, or `your session "Fix the total"`. */
  with: string;
  own?: true;
  title: string;
  severity: Severity;
  summary: string;
  /** The words are about lines that one side proposed and that didn't become both files': whose proposal it is, to who reads this. */
  proposedBy?: "them" | "you";
}

/** The files the session can call agree_on_conflict for, and with whom each is settled: conflict_resolved isn't the tool for these. That it comes says that an office takes part, so the tool is one to have at hand. */
export interface ConflictsOpenLine {
  type: "conflicts-open";
  v: 1;
  files: BeingSettled[];
}

export type ConflictsLine = ConflictNoteLine | ConflictNoteHeldLine | ConflictNoteDroppedLine | ConflictNoticeLine | ConflictsOpenLine;

const TYPES: readonly string[] = ["conflict-note", "conflict-note-held", "conflict-note-dropped", "conflict-notice", "conflicts-open"] satisfies ConflictsLine["type"][];
export const isConflictsLine = (line: { type?: unknown }): line is ConflictsLine => TYPES.includes(line.type as string);
