// Which checkout a hand-over is made from (isoplan-app#466). A session's agent can write and commit
// in a sibling worktree by path while the session's own folder stays on main, so the folder's branch
// may hold none of the work. The hand-over goes from the checkout of the newest file the session's
// lead edited (Edit, Write or NotebookEdit, by its transcript) in the folder's own repo, when that is
// another worktree of it. Edits outside the repo are passed over, since the agent writes the brief
// itself, in the system's temp folder (out-dir.ts), between prepare and hand-over. With no such edit, or the
// folder in no repo, it is the session's folder, as before. Subagents' edits don't count: one in a
// worktree of its own works on that worktree's branch, which isn't the session's work to hand over.
// A session of another coding agent has no transcript of Claude Code's: what it edited is given as a
// list, the newest first (workedIn).

import fs from "node:fs/promises";
import path from "node:path";
import { pathKey } from "../data-layer/git.js";
import { createTrunkTranscripts } from "../runner/trunk-transcript.js";
import type { RunGit } from "./git.js";

const EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
// How many folders of edits outside the repo are passed over before the session's folder is kept.
const MAX_FOLDERS = 20;

/** The absolute paths of the files a transcript's lead edited, newest first. */
export function editedFiles(transcript: string): string[] {
  const files: string[] = [];
  const lines = transcript.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"tool_use"')) continue;
    let ev: { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } } | null;
    try {
      ev = JSON.parse(line);
    } catch {
      continue; // a line still being written
    }
    if (ev?.type !== "assistant" || ev.isSidechain === true || !Array.isArray(ev.message?.content)) continue;
    for (const c of [...(ev.message.content as ({ type?: unknown; name?: unknown; input?: Record<string, unknown> } | null)[])].reverse()) {
      if (c?.type !== "tool_use" || typeof c.name !== "string" || !EDIT_TOOLS.has(c.name)) continue;
      const file = c.input?.file_path ?? c.input?.notebook_path;
      if (typeof file === "string" && path.isAbsolute(file)) files.push(file);
    }
  }
  return files;
}

/** The top of `dir`'s checkout and its repo's common dir, both absolute; null outside a repo. */
async function placeOf(run: RunGit, dir: string, timeoutMs: number): Promise<{ top: string; common: string } | null> {
  const r = await run(["rev-parse", "--show-toplevel", "--git-common-dir"], { cwd: dir, timeoutMs });
  const [top, common] = r.code === 0 && !r.timedOut ? r.stdout.trim().split(/\r?\n/) : [];
  return top && common ? { top, common: path.resolve(dir, common) } : null;
}

// The nearest folder at or above `p` that is there: an edited file, or its folder, may have gone since.
async function nearestFolder(p: string): Promise<string | null> {
  let dir = p;
  while (!(await fs.stat(dir).then((s) => s.isDirectory(), () => false))) {
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return dir;
}

/** `cwd`, or the top of another worktree of its repo that the newest of `files` in that repo is in. */
export async function workedIn(run: RunGit, cwd: string, files: readonly string[], timeoutMs: number): Promise<string> {
  const here = files.length ? await placeOf(run, cwd, timeoutMs) : null;
  if (!here) return cwd;
  const looked = new Set<string>();
  for (const file of files) {
    const dir = await nearestFolder(path.dirname(file));
    if (!dir || looked.has(pathKey(dir))) continue;
    if (looked.size >= MAX_FOLDERS) break;
    looked.add(pathKey(dir));
    const there = await placeOf(run, dir, timeoutMs);
    if (!there || pathKey(there.common) !== pathKey(here.common)) continue;
    return pathKey(there.top) === pathKey(here.top) ? cwd : there.top;
  }
  return cwd;
}

/** The files Claude Code session `sessionId`'s lead edited, newest first, by its transcript; none without one. */
export async function editedInTranscript(projectsDir: string, sessionId: string | null | undefined): Promise<string[]> {
  const transcript = sessionId ? await createTrunkTranscripts(projectsDir).transcriptOf(sessionId) : null;
  return editedFiles(transcript ? await fs.readFile(transcript, "utf8").catch(() => "") : "");
}

/** The folder Claude Code session `sessionId`'s hand-over is made from: see the top of this file. */
export async function workFolder(run: RunGit, cwd: string, projectsDir: string, sessionId: string | undefined, timeoutMs: number): Promise<string> {
  return workedIn(run, cwd, await editedInTranscript(projectsDir, sessionId), timeoutMs);
}
