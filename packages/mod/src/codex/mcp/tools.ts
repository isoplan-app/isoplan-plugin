// What a tool of Isoplan's is, for Codex. Two kinds share the list:
//
// - Codex's own: the one its hooks call and the one that names the footer. They are kept from the model
//   (`_meta.ui.visibility`), which would otherwise be told of them, and refuse a call that is the model's
//   all the same: only a model's call has a `callId`.
// - The model's, for its person's work.
//
// Every one is approved beforehand in codex/mcp.json, by name, so a call never asks the person; a tool is
// listed in both (plugin.test.ts checks it).

import type { Forms } from "./forms.js";

export interface ToolCall {
  /** The thread that calls: the session's lead's, or a subagent's. Null when Codex didn't say. */
  thread: string | null;
  /** The session it belongs to: `thread` for the lead's own. Only a model's call says it. */
  session: string | null;
  /** The model's name for this one call; null for Codex's own. */
  callId: string | null;
  /** The turn or the hook that called was stopped: whatever runs for it ends too. */
  signal: AbortSignal;
  forms: Forms;
}

export interface ToolAnswer {
  text: string;
  /** The model is told it failed. */
  failed?: true;
}

export interface Tool {
  name: string;
  title?: string;
  description: string;
  inputSchema: object;
  /** For Codex itself, never the model. */
  isCodexsOwn?: true;
  /** Changes nothing on this computer. */
  isReadOnly?: true;
  /** What it offers Codex's own screen: the footer. */
  entrypoints?: readonly { type: string; resourceUri: string }[];
  run(args: Record<string, unknown>, call: ToolCall): Promise<ToolAnswer>;
}

/** The tool as `tools/list` gives it. */
export function listed({ name, title, description, inputSchema, isCodexsOwn, isReadOnly, entrypoints }: Tool): object {
  const meta = { ...(isCodexsOwn && { ui: { visibility: ["app"] } }), ...(entrypoints && { "openai/ui": { entrypoints } }) };
  return {
    name,
    ...(title && { title }),
    description,
    inputSchema,
    ...(isReadOnly && { annotations: { readOnlyHint: true } }),
    ...(Object.keys(meta).length > 0 && { _meta: meta }),
  };
}
