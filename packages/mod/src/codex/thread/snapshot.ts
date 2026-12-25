// What Codex says of the session on the screen each time it reads the footer, about once a second and
// soon after something changes. It goes with the read, under SNAPSHOT_KEY; a read without it isn't
// Codex's screen's: the model can read the footer's address too.
//
// Only what Isoplan uses is here, by Codex's own names. Every part of it is checked, and one that is
// missing or odd is left out, so a Codex that words something new never breaks the footer.

import { isObject } from "../mcp/json-rpc.js";

export const SNAPSHOT_KEY = "com.openai/codex-statusline-state";

/** `ready` is the only one in which the session takes a prompt with no turn running. */
export type RunState = "starting" | "ready" | "working" | "waiting" | "thinking";

export interface Snapshot {
  /** The thread's id. */
  thread: string;
  /** Null until Codex names it, which it first does with the person's own first words. */
  name: string | null;
  /** The thread's folder. */
  folder: string | null;
  state: RunState | null;
  model: { name: string; reasoning: string | null } | null;
  /** The model's context window in tokens, and how much of it is used. */
  contextWindow: number | null;
  contextUsedPercent: number | null;
  /** It shows tokens used in all: from the session's first answer on. */
  isUsed: boolean;
  /** What Codex does when something needs the person's yes: `on-request`, `granular`, `never`. */
  approvals: string | null;
  /** Who gives that yes: `user`, or `auto-review`, Codex's own reviewer. */
  reviewer: string | null;
  /** The items of Codex's own status line the person has on, by its names for them. */
  items: string[];
  /** The Codex drawing the footer, and the version of its footer elements. */
  codex: string | null;
  elements: number;
  /** All of it as Codex sent it, for what the footer shows in place of Codex's own (footer/codex-items.ts). */
  sent: Record<string, unknown>;
}

const STATES = new Set<unknown>(["starting", "ready", "working", "waiting", "thinking"] satisfies RunState[]);

export const object = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});
export const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
export const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The snapshot in a read's `_meta`; null when there is none, or it names no thread. */
export function readSnapshot(meta: Record<string, unknown>): Snapshot | null {
  const sent = object(meta[SNAPSHOT_KEY]);
  const thread = object(sent.thread);
  const id = text(thread.id);
  if (!id) return null;
  const model = object(thread.model);
  const usage = object(thread.usage);
  const context = object(usage.context);
  const app = object(sent.app);
  const items = object(sent.config).statusline_items;
  const name = text(model.display_name);
  const state = object(thread.agent).state;
  return {
    thread: id,
    name: text(thread.name),
    folder: text(object(thread.workspace).cwd),
    state: STATES.has(state) ? (state as RunState) : null,
    model: name ? { name, reasoning: text(model.reasoning_level) } : null,
    contextWindow: number(context.context_window_size),
    contextUsedPercent: number(context.used_percentage),
    isUsed: isObject(usage.total),
    approvals: text(object(thread.approval).policy),
    reviewer: text(object(thread.approval).reviewer),
    items: Array.isArray(items) ? items.filter((item) => typeof item === "string") : [],
    codex: text(app.cli_version),
    elements: number(app.ui_extensions_version) ?? 1,
    sent,
  };
}
