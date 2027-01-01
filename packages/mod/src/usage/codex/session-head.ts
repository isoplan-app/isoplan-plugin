// Who a session file is about, from its first line. Only the first: a subagent that was given its parent's history has
// the parent's own first line as its second.

import type { Day } from "../types.js";
import { dayOf, fields, text, UnknownShape, type Entry } from "./values.js";

/**
 * - `session`: a person talks to it.
 * - `script`: a run of `codex exec`. Its tokens count and it is no session.
 * - `subagent`: started by another agent.
 * - `helper`: what Codex starts by itself (approval reviews, memory, compaction, a title). Its tokens count, nothing else.
 */
export type Kind = "session" | "script" | "subagent" | "helper";

export interface Head {
  id: string;
  kind: Kind;
  /** The session a subagent belongs to; null when this Codex didn't say, and its parent leads there. */
  root: string | null;
  parent: string | null;
  /** Whether `codex exec` ran it, also said of the subagents of such a run. */
  byScript: boolean;
  started: Day;
  cwd: string | null;
  remote: string | null;
  /** It goes on from another file's lines without copying them. */
  continues: boolean;
  /** The session it was forked from; null for one that is no fork. */
  forkedFrom: string | null;
  /** It is a fork that doesn't say that it goes on so: it may start with copies of the other file's lines. */
  mayCopy: boolean;
  /** The first line that is its own, when it says so. */
  ownFrom: number | null;
}

export function headOf({ type, payload }: Entry): Head {
  const id = text(payload.id);
  const started = dayOf(payload.timestamp);
  if (type !== "session_meta" || !id || !started) throw new UnknownShape("no session_meta");
  const spawned = fields(fields(fields(payload.source).subagent).thread_spawn);
  const root = text(payload.session_id);
  const forkedFrom = text(payload.forked_from_id);
  const continues = payload.history_base !== undefined && payload.history_base !== null;
  return {
    id,
    kind: kindOf(payload.source, payload.thread_source),
    root: root === id ? null : root,
    parent: text(payload.parent_thread_id) ?? text(spawned.parent_thread_id),
    byScript: payload.source === "exec" || payload.originator === "codex_exec",
    started,
    cwd: text(payload.cwd),
    remote: text(fields(payload.git).repository_url),
    continues,
    forkedFrom,
    mayCopy: !continues && forkedFrom !== null,
    ownFrom: typeof payload.subagent_history_start_ordinal === "number" ? payload.subagent_history_start_ordinal : null,
  };
}

function kindOf(source: unknown, threadSource: unknown): Kind {
  const { subagent, internal } = fields(source);
  if (threadSource !== undefined && threadSource !== null && threadSource !== "user" && threadSource !== "subagent") return "helper";
  if (internal !== undefined) return "helper";
  if (subagent !== undefined) return fields(subagent).thread_spawn !== undefined ? "subagent" : "helper";
  if (threadSource === "subagent") return "subagent";
  return source === "exec" ? "script" : "session";
}
