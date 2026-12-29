// The files an agent touched, and what it is doing, as facts: each placed in the repo it landed in
// (attribution.ts). Every coding agent's source makes its facts here, so the same change gives the same
// file, key and branch whichever agent made it (ADR 0018).

import type { AgentFact, FileFact } from "@isoplan/protocol";
import type { Attribution, Placed } from "./attribution.js";
import type { Config } from "./config.js";
import { editedKey } from "./edited-files.js";
import { iso } from "./iso-time.js";

/** One tool call's file: `path` as the call named it, resolved against `cwd` when it is relative. */
export interface Touch {
  at: number;
  cwd: string | null;
  /** The tool. */
  name: string;
  path: string;
}

// Pushes { agent, file, key, name, at } to `list` for each file `touches` names by one of `tools`: the
// file relative to the innermost worktree it is in, its key and its own name, with that repo when it
// isn't the session's own (attribution.ts), at its newest time, one per repo and file. In no repo: dropped. Whether it may
// leave the machine is decided later (forOffice). With `withBranch` (edits), the branch of the
// checkout the newest touch was in, so a conflict note names it (isoplan-app#484), and where the file is on
// this computer goes to `place.edited`; reads go without either.
// Returns the touches still inside the window.
export async function addFiles(list: FileFact[], agent: string, touches: Touch[], tools: string[], now: number, config: Pick<Config, "touchedWindowMinutes">, place: Attribution, withBranch = false): Promise<Touch[]> {
  const since = now - config.touchedWindowMinutes * 60000;
  const kept = touches.filter((t) => t.at >= since);
  const newest = new Map<string, { placed: Placed; at: number; path: string }>();
  for (const t of kept) {
    if (!tools.includes(t.name) || !t.cwd) continue;
    const placed = await place.file(t.path);
    if (!placed) continue;
    const key = `${placed.project?.id ?? ""}\n${placed.file}`;
    if (!((newest.get(key)?.at ?? -Infinity) >= t.at)) newest.set(key, { placed, at: t.at, path: t.path });
  }
  for (const { placed: { branch, ...placed }, at, path } of newest.values()) {
    list.push({ agent, ...placed, ...(withBranch && branch && { branch }), at: iso(at) });
    if (withBranch && placed.key) place.edited.set(editedKey(agent, placed.key), { path, at });
  }
  return kept;
}

type Doing = NonNullable<AgentFact["doing"]>;

/**
 * What an agent's last call has it doing: `kind`, the file relative to the worktree it is in, with its
 * own name and its repo when that isn't the session's, as for edits (its key isn't kept: the server
 * matches edits, not what an agent is doing); in no repo the file is dropped. A shell command with no
 * file names the repo its programs ran in (`dir`).
 */
export async function doingAt(kind: Doing["kind"], call: { file: string | null; dir?: string; cwd: string | null; at: number }, place: Attribution, fallbackMs: number): Promise<Doing> {
  const placed: Partial<Placed> | null = call.file && call.cwd ? await place.file(call.file) : call.dir ? await place.dir(call.dir) : null;
  const { key: _key, branch: _branch, ...shown } = placed ?? {};
  return { kind, ...shown, since: iso(call.at, fallbackMs) };
}
