// What a take tells the agent that now has the work: where it is checked out, what it should do
// first, and the brief. Codex cuts the middle out of a tool's or a hook's answer past a length, so
// for such an agent a longer brief is given from its start, with the whole of it in a file
// (HandoverCall.longestText). The take is done by now and its code used, so this always answers: a
// brief that can't be put in a file is given whole, saying what may be missing of it.

import fs from "node:fs/promises";
import path from "node:path";
import { handoffBranch } from "./git.js";
import type { HandoverCall } from "./handover-call.js";
import { handoffDir } from "./take.js";
import type { TakenHere } from "./take-here.js";

/** Where the work is now, in each of its repos, and what wasn't checked out. */
function whereItIs(call: Pick<HandoverCall, "folder" | "words">, { handoff, dir, shared, failures }: TakenHere): string {
  const branch = handoffBranch(handoff.id);
  const done = handoff.repos.filter((r) => r.path !== "." && !failures.some((f) => f.repo === r.path));
  return [
    !handoff.repos.some((r) => r.path === ".")
      ? ""
      : shared !== null
        ? `Another session is working in ${shared}, so the take left that folder as it is. The work is in the worktree ${dir}, on ${branch}. This session's own folder is still ${call.folder}: work only in ${dir}, with full paths in it, and start each shell command with cd "${dir}". Tell the person the work is in ${dir}. ${call.words.editingBeside(dir)}`
        : `The repo at ${dir} is now on ${branch}.`,
    done.length ? `These repos in ${dir} are now on their handoff branches: ${done.map((r) => `${r.path} (${r.branch})`).join(", ")}.` : "",
    ...failures.map((f) => `The checkout of ${f.repo} failed, so that repo is as it was:\n${f.output}`),
  ]
    .filter(Boolean)
    .join("\n");
}

const setupNote = ({ setup, shared, dir }: TakenHere): string[] =>
  !setup
    ? []
    : shared !== null
      ? [`The repo's worktree setup script has NOT been run in ${dir}: \`${setup}\` (from isoplan.json). Run it there before working, if the work needs it.`]
      : [`The repo's worktree setup script has NOT been run here: \`${setup}\` (from isoplan.json). Run it only if this folder isn't set up yet.`];

/** The whole of what the agent is told, the brief last. `opening` goes first, when the take has more to say of itself (take-by-key.ts). */
export async function takenText(call: Pick<HandoverCall, "folder" | "words" | "claudeDir" | "longestText">, taken: TakenHere, opening?: string): Promise<string> {
  const { handoff } = taken;
  const first = (what: string) => `Read ${what} below, then investigate the code yourself, then confirm or correct what you find with the session it came from, through ${call.words.askTool}, before changing anything`;
  const above = handoff.task
    ? [`You have taken Isoplan spin-off ${handoff.id}: a new task of your own, and this session has it now.`, whereItIs(call, taken), ...setupNote(taken), `${first("your task and its brief")}; that session carries on with its own work.`, "", "Your task:", "", handoff.task, "", "The brief, written for that task:", ""]
    : [`You have taken Isoplan handoff ${handoff.id}, and this session has the work now.`, whereItIs(call, taken), ...setupNote(taken), `${first("the brief")}.`, "", "The brief:", ""];
  const head = [...(opening ? [opening, ""] : []), ...above].join("\n");
  const whole = `${head}\n${handoff.brief}`;
  if (!call.longestText || Buffer.byteLength(whole) <= call.longestText) return whole;
  const file = path.join(handoffDir(call.claudeDir, handoff.id), "brief.md");
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, handoff.brief, { mode: 0o600 });
  } catch (err) {
    const missing = `The brief below is longer than this answer can be, and it couldn't be put in a file here (${(err as Error).message}), so its middle may be missing. Ask the session it came from for what is, through ${call.words.askTool}, before you go on.`;
    return `${missing}\n\n${whole}`;
  }
  const rest = `\n\nThat is only the start of the brief, which is long. Read the whole of it in ${file} before you go on.`;
  return `${head}\n${startOf(handoff.brief, call.longestText - Buffer.byteLength(`${head}\n${rest}`))}${rest}`;
}

/** The start of `text`, at most `bytes` long, with no character cut in two. */
const startOf = (text: string, bytes: number) =>
  Buffer.from(text)
    .subarray(0, Math.max(0, bytes))
    .toString("utf8")
    .replace(/\uFFFD+$/, "");
