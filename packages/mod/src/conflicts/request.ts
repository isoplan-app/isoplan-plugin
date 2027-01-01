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

const isText = (v: unknown, most: number): v is string => typeof v === "string" && !!v && v.length <= most;
/** What the agent gave the tool is read where it is carried out (tool-arguments.ts). */
export function isConflictRequest(request: unknown): request is ConflictRequest {
  const r = request as Partial<Record<"do" | "key" | "said" | "server" | "id" | "revision", unknown>> | null;
  if (r?.do === "agree-on-conflict") return isText(r.key, 200) && !!r.said && typeof r.said === "object" && !Array.isArray(r.said);
  return r?.do === "shown" && isText(r.server, 2000) && isText(r.id, 64) && (r.revision === undefined || Number.isInteger(r.revision));
}
export const isPipeConflict = (m: { type?: unknown; session?: unknown; cwd?: unknown; request?: unknown }): m is PipeConflict => m.type === "conflict" && typeof m.session === "string" && typeof m.cwd === "string" && isConflictRequest(m.request);

/** What an agent is told when this computer's app can't be asked. */
export const NOT_CONNECTED = "Isoplan isn't running on this computer, or this session isn't connected to it, so nothing was sent. Try it once more in a minute; if that fails too, tell your person what there is to agree on, and go on with your work.";
