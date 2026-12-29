// The transcripts Claude Code keeps, as they are laid out under `<claude dir>/projects`:
//
//   <project>/<session>.jsonl                                       the lead's
//   <project>/<session>/subagents/agent-*.jsonl                     its subagents'
//   <project>/<session>/subagents/workflows/<run>/agent-*.jsonl     its workflows' agents', subagents too
//
// A run's journal.jsonl beside its agents repeats what they did, so it is never read.

import fs from "node:fs/promises";
import path from "node:path";

export interface Transcript {
  /** Its path under the projects folder, with forward slashes. */
  name: string;
  path: string;
  lead: boolean;
}

/** Every session's transcripts, its lead's first, by session id; null when there is no projects folder. */
export async function listTranscripts(projects: string): Promise<Map<string, Transcript[]> | null> {
  const top = await fs.readdir(projects, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!top) return null;
  const sessions = new Map<string, Transcript[]>();
  const add = (session: string, parts: string[], lead: boolean) => {
    const files = sessions.get(session) ?? [];
    const file = { name: parts.join("/"), path: path.join(projects, ...parts), lead };
    if (lead) files.unshift(file);
    else files.push(file);
    sessions.set(session, files);
  };
  for (const project of top) {
    if (!project.isDirectory()) continue;
    for (const entry of await list(projects, project.name)) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) add(entry.name.slice(0, -".jsonl".length), [project.name, entry.name], true);
      if (!entry.isDirectory()) continue;
      const under = [project.name, entry.name, "subagents"];
      const agents = async (folder: string[]) => {
        for (const f of await list(projects, ...folder)) if (f.isFile() && /^agent-.+\.jsonl$/.test(f.name)) add(entry.name, [...folder, f.name], false);
      };
      await agents(under);
      for (const run of await list(projects, ...under, "workflows")) if (run.isDirectory()) await agents([...under, "workflows", run.name]);
    }
  }
  return sessions;
}

const list = (...parts: string[]) => fs.readdir(path.join(...parts), { withFileTypes: true }).catch(() => []);
