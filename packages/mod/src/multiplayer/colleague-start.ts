// Opening a colleague's session in a multiplayer session (isoplan-app#530), driven from the floor, in a
// terminal or in Orca alike: the flags Claude Code runs with, and its first instruction.
//
// - The flags: the model and effort of runner.json's `multiplayer`, and no tool that edits files.
//   Never --restricted, --setting-sources or anything else that would leave Isoplan's hooks module out
//   of the session, since that is what keeps the rest of the rule (multiplayer-read-only.ts). The tools of
//   other plugins and MCP servers stay as they are, and nothing checks what those change.
// - The first instruction is one short line a person can read, naming a file: the session's own
//   brief.md in the start's folder (runner/start-where.ts startDir), filled from
//   prompts/multiplayer-colleague.md. What the owner or their agent wrote is quoted in it.
// - The brief says what is true of the code in the folder: how far it is behind the branch the owner
//   works on, as that is on the remote now, or that this couldn't be checked. The folder itself is
//   left as it is: it may be the colleague's own, with work of theirs in it.

import fs from "node:fs/promises";
import path from "node:path";
import type { MultiplayerStart } from "@isoplan/protocol";
import { quote } from "../ask/text.js";
import type { RunGit } from "../handoff/git.js";
import { noHooks } from "../handoff/take.js";
import { fill } from "../runner/prompts.js";
import { colleagueTitle, type ColleagueSessions } from "./colleague-sessions.js";

/** What a colleague's session runs on, from runner.json's `multiplayer`, kept with a driven one so it opens again on the same. */
export interface ColleagueModel {
  model?: string;
  effort?: string;
}

/** The brief's name in the start's own folder. */
const BRIEF_FILE = "brief.md";

/** The tools Claude Code runs a colleague's session without. */
export const COLLEAGUE_DISALLOWED_TOOLS = "Edit,Write,NotebookEdit";

/** The flags a colleague's session has every time it opens, the first and with --resume. */
export const colleagueArgs = ({ model, effort }: ColleagueModel): string[] => [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), "--disallowedTools", COLLEAGUE_DISALLOWED_TOOLS];

/**
 * Lets the session read its own brief, in the start's folder `dir`, and nothing else there. Added with
 * --add-dir, Claude Code would first ask the colleague in a terminal whether they trust that folder, with
 * "No, exit" chosen. The rule names the folder by its own id alone, since the path to it holds the
 * person's name, in which a bracket would be read as a pattern.
 */
export const readsItsBrief = (dir: string): string[] => ["--allowedTools", `Read(//**/isoplan/starts/${path.basename(dir)}/${BRIEF_FILE})`];

/** `args` as someone types them in a terminal, in any shell: quoted unless plain letters, digits, - . and _. */
export const typed = (args: string[]): string => args.map((a) => (/^[\w.-]+$/.test(a) ? a : `"${a.replace(/["$`\\]/g, "")}"`)).join(" ");

/**
 * Someone's name or title as part of a line that starts Claude Code: on one line, with no double quote,
 * which a Windows terminal's launcher can't carry, and starting with a letter or a digit, so it is
 * never read as a flag or a command. Empty when nothing is left.
 */
export const onALine = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/"/g, "'")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim();

/** The session's first message. The one who reads it is the colleague; the notes in `file` are for their agent. */
export const firstMessage = (owner: string, title: string, file: string): string => `${onALine(owner) || "Someone"} wants your view: ${onALine(title) || "their work"}. Isoplan's notes for the agent are in ${file}.`;

// A branch name that can stand in a command the agent is told to run: git allows quotes, $ and ` in one, and it is someone else's.
export const PLAIN_BRANCH = /^[\p{L}\p{N}_][\p{L}\p{N}_./@+#-]*$/u;

/** How the code in a folder stands against a branch as its remote has it now: how many commits it lacks, or null when that couldn't be found out. */
export type Behind = { branch: string; commits: number | null } | null;

/** Fetches `branch` from origin, changing nothing in `folder`, and counts what `folder` lacks of it. Null with no branch to check, or one whose name can't stand in a command. */
export async function howFarBehind(run: RunGit, folder: string, branch: string | undefined, timeoutMs: number): Promise<Behind> {
  if (branch === undefined || !PLAIN_BRANCH.test(branch)) return null;
  const git = (args: string[]) => run(args, { cwd: folder, timeoutMs });
  const remote = `refs/remotes/origin/${branch}`;
  try {
    if ((await git(["check-ref-format", `refs/heads/${branch}`])).code !== 0) return null;
    if ((await git([...(await noHooks()), "fetch", "origin", `+refs/heads/${branch}:${remote}`])).code !== 0) return { branch, commits: null };
    const count = await git(["rev-list", "--count", `HEAD..${remote}`]);
    const commits = /^\d+$/.test(count.stdout.trim()) && count.code === 0 ? Number(count.stdout.trim()) : null;
    return { branch, commits };
  } catch {
    return { branch, commits: null };
  }
}

/** What the brief says of the code in the folder, as it was when `then`. */
export function codeText(owner: string, behind: Behind, then = "this session opened"): string {
  const newest = `${owner}'s newest edits are never here: they are on ${owner}'s computer until they are pushed. When this code and the brief disagree, the brief is probably newer.`;
  if (!behind) return `Isoplan couldn't check how old the code in this folder is, since it doesn't know which branch ${owner} works on, or can't use its name. Say so when it matters. ${newest}`;
  const { branch, commits } = behind;
  if (commits === null) return `${owner} works on the branch ${branch}. Isoplan couldn't check whether the code in this folder is up to date with it: the branch may not be pushed, or the remote didn't answer. Say so when it matters. ${newest}`;
  if (commits === 0) return `${owner} works on the branch ${branch}. When ${then}, this folder had every commit pushed to it. ${newest}`;
  return `${owner} works on the branch ${branch}. This folder is ${commits} ${commits === 1 ? "commit" : "commits"} behind it, as it was pushed when ${then}. Read the newer code with \`git show origin/${branch}:<file>\`, and see what changed with \`git diff HEAD...origin/${branch}\`. ${newest}`;
}

/** How long before `now` something was, in words. */
export function ago(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const said = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  if (minutes < 1) return "less than a minute";
  if (minutes < 120) return said(minutes, "minute");
  return minutes < 48 * 60 ? said(Math.floor(minutes / 60), "hour") : said(Math.floor(minutes / 1440), "day");
}

/** The brief for the agent, from prompts/multiplayer-colleague.md, or Codex's own. `then`: what happened just now. */
export function colleagueBrief(template: string, m: MultiplayerStart, behind: Behind, now: number, then?: string): string {
  const owner = onALine(m.owner) || "The owner";
  return fill(template, {
    owner,
    colleague: onALine(m.colleague) || "your person",
    title: quote(m.title),
    summary: quote(m.summary),
    view: m.view ? quote(m.view) : `${owner} didn't say. Ask your person what they want to look at, once you have told them what the work is.`,
    written: m.briefAt,
    age: ago(now - Date.parse(m.briefAt)),
    brief: quote(m.brief),
    code: codeText(owner, behind, then),
  }).trim();
}

/** What session.ts and start-where.ts need to open one. */
export interface ColleagueStart {
  /** Its title and Claude Code's name for it. */
  name: string;
  model: ColleagueModel;
  /** Writes the brief into `dir`, the start's own folder, for a session opening in `folder`, and gives the first message, which names it. */
  brief(folder: string, dir: string): Promise<string>;
}

export interface ColleagueStartsOptions {
  sessions: ColleagueSessions;
  run: RunGit;
  /** The start's own folder for a session (start-where.ts startDir). */
  dir: (session: string) => string;
  /** runner.json's `multiplayer`. */
  model: () => Promise<ColleagueModel | undefined>;
  /** prompts/multiplayer-colleague.md. */
  template: () => Promise<string>;
  /** How long each git command may take. */
  timeoutMs: () => Promise<number>;
  now?: () => number;
}

/** Readies a colleague's session for a start from the office at `server` (session.ts DriverOptions.colleague): recorded on this computer before anything of it opens. */
export function createColleagueStarts(o: ColleagueStartsOptions): (server: string, m: MultiplayerStart, branch: string | undefined) => Promise<ColleagueStart & { dir: string }> {
  const now = o.now ?? Date.now;
  return async (server, m, branch) => {
    const owner = onALine(m.owner) || "someone";
    const { model, effort } = (await o.model()) ?? {};
    await o.sessions.add({ session: m.session, server, owner, at: new Date(now()).toISOString() });
    return { name: colleagueTitle(owner), model: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, dir: o.dir(m.session), brief: briefWriter(o, m, branch) };
  };
}

/** The brief's writer for one start. `branch`: the one its start names, the owner's when the start doesn't say theirs. */
export function briefWriter(o: { run: RunGit; template: () => Promise<string>; timeoutMs: () => Promise<number>; now?: () => number }, m: MultiplayerStart, branch: string | undefined): ColleagueStart["brief"] {
  return async (folder, dir) => {
    const behind = await howFarBehind(o.run, folder, m.ownerBranch ?? branch, await o.timeoutMs());
    const text = colleagueBrief(await o.template(), m, behind, (o.now ?? Date.now)());
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, BRIEF_FILE);
    await fs.writeFile(file, text + "\n");
    return firstMessage(m.owner, m.title, file);
  };
}
