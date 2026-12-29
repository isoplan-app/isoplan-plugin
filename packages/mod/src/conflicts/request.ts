// What a coding agent asks its session's app about a conflict with another agent (isoplan-app#490). Codex's
// side of a session asks in the app itself; Claude Code's hooks module runs `node dist/conflict.js --session <id>
// --cwd <folder>` (main.ts) with a ConflictRequest as JSON on stdin, which goes to the runner over its pipe
// (src/pipe) as a PipeConflict. The script prints what the agent is told, and exits 0, or 2 when nothing was
// sent.

export type ConflictRequest =
  /** A call of agree_on_conflict: its id, and its arguments as the agent gave them. */
  | { do: "agree-on-conflict"; key: string; said: Record<string, unknown> }
  /** A line of the conflict's (lines.ts) was shown, at its `revision`, if it had one. Nothing is printed. */
  | { do: "shown"; server: string; id: string; revision?: number };

/** One on the runner's pipe, from the hooks module of `session`. */
export interface PipeConflict {
  type: "conflict";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  request: ConflictRequest;
}
