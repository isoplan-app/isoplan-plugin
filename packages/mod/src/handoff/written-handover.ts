// What the agent writes for a hand-over: its title and summary for people (isoplan-app ADR 0017),
// the brief for the agent that takes it, and a spin-off's task. The hand-over (hand-over.ts) asks for
// each when its turn to be checked comes, so a hand-over with several things wrong is always told the
// same one first, wherever they come from: files (written-in-files.ts) or a tool's arguments
// (written-as-text.ts).

import { MAX_HANDOFF_SUMMARY_LENGTH, MAX_HANDOFF_TITLE_LENGTH, MAX_TASK_LENGTH } from "@isoplan/protocol";
import type { HowItIsCalled } from "./how-it-is-called.js";
import { stop } from "./stop.js";

export interface Brief {
  title: string;
  summary: string;
  brief: string;
  /** Where these are, for taking a secret out of them: "Take that out of <at>". */
  at: string;
}

export interface WrittenHandover {
  /** Stops when a part is missing or too long. `to` is who it is for. */
  brief(to: string): Promise<Brief>;
  /** The new task of handoff `id`, or null when it has none; stops when it is empty or too long. */
  task(id: string): Promise<{ task: string; at: string } | null>;
  /** The handover went: what was kept of it here can go. */
  sent(id: string): Promise<void>;
}

type Limit = { max: number; rather: string };
const TITLE: Limit = { max: MAX_HANDOFF_TITLE_LENGTH, rather: "one to four plain words" };
const SUMMARY: Limit = { max: MAX_HANDOFF_SUMMARY_LENGTH, rather: "one or two short sentences" };

const checked = (text: string, name: string, { max, rather }: Limit, called: HowItIsCalled): string => {
  if (text.length > max) stop(`${name} is ${text.length} characters long; it can be at most ${max}, ${rather}. Shorten it and ${called.handOverAgain}.`);
  return text;
};
/** `title` once it is short enough; `name` is how it is spoken of: "The title at the top of <file>". */
export const checkedTitle = (title: string, name: string, called: HowItIsCalled) => checked(title, name, TITLE, called);
export const checkedSummary = (summary: string, name: string, called: HowItIsCalled) => checked(summary, name, SUMMARY, called);

/** The task once it is something, and short enough; `name` is how it is spoken of: "The task at <file>". */
export function checkedTask(written: string, name: string, called: HowItIsCalled): string {
  const task = written.trim();
  if (!task) stop(`${name} is empty.`);
  if (task.length > MAX_TASK_LENGTH) stop(`${name} is ${task.length} characters long; a task can be at most ${MAX_TASK_LENGTH}. Shorten it and ${called.handOverAgain}.`);
  return task;
}
