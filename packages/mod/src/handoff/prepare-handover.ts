// The first step of a hand-over from inside a session: which office it goes to, what would go, and a
// new handoff id, with nothing pushed or sent yet. The agent then writes the brief it is asked for
// (prompts/brief.md, or spin-off.md for a task of its own) and calls the hand-over (hand-over.ts).
//
// `me` (or `myself`) hands the room to a new session of the person's own (isoplan-app/isoplan#109):
// the office server takes it as the sender when nobody in the office is called that, the brief is
// asked for as written for that new session, and what is printed says so.

import fs from "node:fs/promises";
import path from "node:path";
import type { Office } from "../data-layer/config.js";
import { fill, loadPrompts } from "../runner/prompts.js";
import { receiverName, toSelf } from "./accepted-input.js";
import { gitFailed, HandoffGitError, newHandoffId, prepare, untrackedLine, type Prepared } from "./git.js";
import { settingsOf, type HandoverCall } from "./handover-call.js";
import { officeHere, takesHere } from "./offices-here.js";
import { makePrepareFolder, taskFileOf, tidyPrepareFolders } from "./prepare-folder.js";
import { stop } from "./stop.js";
import { workedIn } from "./worked-in.js";

export interface PrepareAsked {
  to: string | null | undefined;
  /** The office the person picked, by its label, address or host; null when they weren't asked. */
  office: string | null;
  /** A spin-off (#91): a hand-over with a task of its own. */
  spinOff: boolean;
  /** Its task as the person gave it, kept with the handoff until the hand-over; without it the brief request names the file the agent writes it to. */
  task?: string | null;
}

export interface PreparedHandover {
  id: string;
  /** Who it is for, as it was given. */
  to: string;
  office: Office;
  /** Whether more than one office takes the repo, so the hand-over has to be told which. */
  several: boolean;
  /** The folder made for it (prepare-folder.ts). */
  folder: string;
  prepared: Prepared;
  /** The checkout it is made from is another worktree of the repo than the session's folder. */
  elsewhere: boolean;
  /** What to write the brief like. */
  request: string;
}

/** What a hand-over from the session would take, prepared by git (git.ts): the checkout, and its repos. */
export async function whatGoes(call: HandoverCall, server: string): Promise<{ work: string; prepared: Prepared }> {
  const s = await settingsOf(call);
  const timeoutMs = s.gitTimeoutSeconds * 1000;
  const work = await workedIn(call.run, call.folder, await call.editedFiles(), timeoutMs);
  const prepared = await prepare(call.run, work, timeoutMs, s.repoSearchDepth, undefined, await takesHere(call, server)).catch((err: unknown) => stop(err instanceof HandoffGitError ? `Can't hand over from here: ${gitFailed(err)}.` : String(err)));
  return { work, prepared };
}

export async function prepareHandover(call: HandoverCall, asked: PrepareAsked): Promise<PreparedHandover> {
  const to = receiverName(asked.to);
  await tidyPrepareFolders(call.claudeDir);
  const { office, several } = await officeHere(call, asked.office);
  const { work, prepared } = await whatGoes(call, office.server);
  const id = newHandoffId();
  const folder = await makePrepareFolder(id);
  const prompts = await loadPrompts(path.join(call.modDir, "prompts"));
  const values = { to: toSelf(to) ? call.words.ownNewSession : to, untracked: untrackedLine(prepared.files) };
  const taskFile = taskFileOf(id);
  if (asked.spinOff && asked.task) await fs.writeFile(taskFile, asked.task, { mode: 0o600 });
  const request = asked.spinOff ? fill(prompts.spinOff, { ...values, task: asked.task || `The task as written in ${taskFile}.` }) : fill(prompts.brief, values);
  return { id, to, office, several, folder, prepared, elsewhere: work !== call.folder, request };
}
