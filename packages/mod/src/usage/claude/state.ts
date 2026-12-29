// What the Claude Code reader keeps between counts, in history.json: for every session, what it adds
// to each day and how far each of its transcripts was read. A day's numbers are only ever added to, so
// they outlive the transcripts, which Claude Code deletes after a while.
//
// Once all of a session's transcripts have been gone for a while, its share goes into `past`, day by
// day, and only its id and its last moment stay, so a transcript that comes back (a restored backup)
// isn't counted twice.

import type { Day } from "../types.js";

/** Tokens written, newly read and read again, of one model. */
export type TokenCounts = [written: number, newRead: number, reRead: number];

/** The newest reply read, whose next line replaces its counts: a reply is written a line per block. */
export interface Reply {
  id: string;
  day: Day;
  model: string;
  counts: TokenCounts;
}

/** How far one transcript was read. */
export interface Cursor {
  offset: number;
  /** Its size and write time when it was last read: with both unchanged it isn't opened. */
  size: number;
  mtimeMs: number;
  /** tailBefore(offset): different once the file was written anew. */
  tail: string;
  /** The newest moment read, in ms since the epoch. */
  lastAt: number;
  /** Nothing up to this moment counts: the file was written anew, or came back, and holds what was counted already. */
  countedUpTo?: number;
  reply?: Reply;
  /** Skill calls with no result yet, by the call's id. */
  skillCalls?: Record<string, { day: Day; skill: string }>;
  /** The files that calls with no result yet are to edit, by the call's id. */
  editCalls?: Record<string, { day: Day; files: string[]; shell?: true }>;
  /** A lead's replies, typed skills and conflict notes, each as a short hash, separated by spaces: a session continued in a new file repeats them there. */
  seen?: string;
  /** The day of a line in a shape the reader doesn't know, where it stopped. */
  stoppedOn?: Day;
}

/** What a session's agents did on a day. */
export interface SessionDay {
  /** The lead, or a subagent, replied. */
  replied?: true;
  /** The lead's first reply was on this day. */
  started?: true;
  /** Subagents whose first reply was on this day. */
  subagents?: number;
  /** By the model's name as Claude Code wrote it. */
  tokens?: Record<string, TokenCounts>;
  skills?: Record<string, number>;
  conflicts?: number;
}

export interface SessionState {
  /** By the transcript's name under the projects folder. */
  files: Record<string, Cursor>;
  days: Record<Day, SessionDay>;
  /** The lead replied to someone in a terminal or an app, not to a script. */
  person?: true;
  /** The floor drove it: a person's, though it runs as a script's would (whose-session.ts). */
  driven?: true;
  /** Isoplan started it for itself: counted nowhere. */
  own?: true;
  /** Its transcripts came back after its share went into `past`, which holds its start. */
  returned?: true;
  /** Sessions this one repeats replies of: the same conversation, in another file. */
  sameAs?: string[];
  /** The first day it edited a file in each repo, by project id. */
  repos?: Record<string, Day>;
  /** The first day it edited a file in a folder that is gone and can't be placed. */
  unplaced?: Day;
  /** The first day all its transcripts were found gone. */
  goneSince?: Day;
}

/** One day of sessions whose transcripts are long gone, added up. */
export interface PastDay {
  started: number;
  active: number;
  subagents: number;
  tokens: Record<string, TokenCounts>;
  skills: Record<string, number>;
  repos: Record<string, number>;
  unplaced: number;
  conflicts: number;
}

export interface ClaudeState {
  v: 1;
  /** The day of the last count that read the transcripts. */
  countedOn: Day | null;
  sessions: Record<string, SessionState>;
  past: Record<Day, PastDay>;
  /** Sessions in `past`: the newest moment of each that was counted. */
  pastSessions: Record<string, number>;
  /** The project of each repo folder edits were placed in, kept for when the folder is gone. */
  repoFolders: Record<string, string>;
}

export const newState = (): ClaudeState => ({ v: 1, countedOn: null, sessions: {}, past: {}, pastSessions: {}, repoFolders: {} });

/** The state as history.json gave it back; a new one when there is none it can use. */
export function stateFrom(value: unknown): ClaudeState {
  const s = value as ClaudeState | null | undefined;
  const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  return s && s.v === 1 && [s.sessions, s.past, s.pastSessions, s.repoFolders].every(isObject) ? s : newState();
}
