// The ids a session's facts go by, `<source>:<id>`, made and read in one place. `source` is the
// coding agent it runs in and `id` that agent's own id for it: Claude Code's session id, or Codex's
// thread id. Its lead agent is `<source>:<id>:lead`. A subagent is `<source>:<its own id>`, made with
// sessionId as a session's is, under the session its fact names.
//
// On one machine the bare id is used: the runner's pipe, live locks and files are keyed by it.
//
// Nothing here imports zod, and it is published on its own as `@isoplan/protocol/session-id`, so
// what runs inside a coding agent (the hooks module, the pipe's end) doesn't have to carry the schemas.

/** The coding agents whose sessions an office shows (SourceSchema). */
export const SOURCES = ["claude-code", "codex"] as const;

/** A coding agent, as a session's `source` names it. */
export type Source = (typeof SOURCES)[number];

/** A session's or an agent's id, read: the agent it runs in, its bare id, and whether it names the session's lead. */
export interface ParsedSessionId {
  source: Source;
  id: string;
  lead: boolean;
}

const LEAD = ":lead";

const sourceOf = (text: string): Source | null => SOURCES.find((source) => text.startsWith(`${source}:`)) ?? null;

/** The id a session, or a subagent, goes by outside its machine: `<source>:<id>`. */
export const sessionId = (source: Source, id: string): string => `${source}:${id}`;

/** The id of a session's lead agent: `<source>:<id>:lead`. */
export const leadId = (source: Source, id: string): string => sessionId(source, id) + LEAD;

/** What `text` names, or null when it isn't the id of a session or agent of a source known here. */
export function parseSessionId(text: string): ParsedSessionId | null {
  const source = sourceOf(text);
  if (!source) return null;
  const rest = text.slice(source.length + 1);
  const lead = rest.endsWith(LEAD);
  const id = lead ? rest.slice(0, -LEAD.length) : rest;
  return id ? { source, id, lead } : null;
}

/** `text` without its source: a session's bare id. One that names no source known here, such as an id that is bare already, stays as it is. */
export function bareId(text: string): string {
  const source = sourceOf(text);
  return source ? text.slice(source.length + 1) : text;
}
