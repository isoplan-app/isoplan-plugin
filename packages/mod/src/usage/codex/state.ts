// What the Codex counter keeps between passes, in history.json, which never leaves this computer: one count per session
// file, by the file's name. Reading a file again replaces its count, so archiving, compressing or rewriting one never
// adds twice, and a deleted file's count stays.

import type { Day } from "../types.js";
import type { Replies } from "./replies.js";
import type { Head } from "./session-head.js";
import { fields } from "./values.js";

/** Raised when the reading of a file changes, so every file still there is read again. */
const RULES = 2;

/** What one file came to: numbers per day, and the repos and skills by name. */
export interface FileCount extends Pick<Head, "id" | "kind" | "root" | "parent" | "byScript" | "started"> {
  replies: Replies;
  /** The first day it changed a file in each repo, by project id. */
  repos: Record<string, Day>;
  /** The first day it changed a file in a folder that is gone. */
  unplaced: Day | null;
  skills: Record<Day, Record<string, number>>;
  /** Isoplan's possible-conflict notes its agent was given. Absent in a count from before they were counted. */
  conflicts?: Record<Day, number>;
}

/**
 * Why the file as it is now has no count; `count` is then what it came to before, if it ever did. `compressed` is one
 * this Node can't open.
 */
export type Problem = "unknown-shape" | "compressed" | "damaged";

export interface KeptFile {
  stamp: string;
  /** The CODEX_HOME it was last found in. */
  home?: string;
  problem?: Problem;
  count?: FileCount;
}

export interface CodexState {
  rules: number;
  /** Every CODEX_HOME known at the last pass, in one spelling each (homes.ts). */
  homes: string[];
  files: Record<string, KeptFile>;
  /** The project id of each checkout files were placed in, for when it is gone (edited-repos.ts). */
  checkouts: Record<string, string>;
}

/** The state of the last pass, or an empty one. */
export function stateFrom(previous: unknown): CodexState {
  const { rules, homes, files, checkouts } = fields(previous);
  const kept = structuredClone(fields(files)) as CodexState["files"];
  if (rules !== RULES) for (const file of Object.values(kept)) file.stamp = "";
  return { rules: RULES, homes: homesIn(homes), files: kept, checkouts: { ...(fields(checkouts) as CodexState["checkouts"]) } };
}

/** The names of the `files` of a state that have a count. */
export const countedIn = (files: unknown): Set<string> => new Set(Object.entries(fields(files)).flatMap(([name, kept]) => (fields(kept).count ? name : [])));

/** `homes` as a state has them; none in one from before it kept them. */
export const homesIn = (homes: unknown): string[] => (Array.isArray(homes) ? homes.filter((home) => typeof home === "string") : []);
