// Isoplan's hooks in Codex, as they go in hooks.json (install/): each calls this MCP server's
// `agent_event` tool, whose arguments the entry names. The person approves them once, as they are, and
// Codex asks again after any change to one, so this list is meant to stay as it is.
//
// - A placeholder Codex has nothing for makes the hook fail where the person sees it, so an event asks only
//   for the fields Codex always sends with it (agent-events/event.ts).
// - No matcher: what isn't needed is passed over here, where it can change without asking anyone.
// - UserPromptSubmit may run for a day: a menu of Isoplan's opens inside it, and stays while the person is
//   away from their desk. Everything else it does limits itself.
// - It never stops the agent on a failure (`onFailure`), and there is none for the session's end: Codex
//   can't call an MCP server from that one.

import type { AgentEventName } from "../../data-layer/agent-events/event.js";

/** The MCP server's name in codex/mcp.json, which hooks and the footer's setting call it by. */
export const SERVER = "isoplan";
export const HOOK_TOOL = "agent_event";

export interface HookEntry {
  type: "mcp_tool";
  server: string;
  tool: string;
  input: Record<string, string>;
  statusMessage: string;
  timeout: number;
  /** In tokens: a brief comes back with a prompt. */
  additionalContextLimit?: number;
}

const EVERY = ["session_id", "hook_event_name", "transcript_path", "cwd", "model"];
const TURN = [...EVERY, "turn_id"];
const TURN_ALLOWED = [...TURN, "permission_mode"];
const TOOL = [...TURN_ALLOWED, "tool_name", "tool_input", "tool_use_id"];
const END = [...TURN_ALLOWED, "stop_hook_active", "last_assistant_message"];

const FIELDS: Record<AgentEventName, string[]> = {
  SessionStart: [...EVERY, "permission_mode", "source"],
  UserPromptSubmit: [...TURN_ALLOWED, "prompt"],
  PreToolUse: TOOL,
  PostToolUse: [...TOOL, "tool_response"],
  PostModelRequest: [...TURN, "thread_id", "kind", "request_id", "attempt_number", "status", "error", "token_usage", "response_id"],
  SubagentStart: [...TURN_ALLOWED, "agent_id", "agent_type"],
  SubagentStop: [...END, "agent_id", "agent_type", "agent_transcript_path"],
  Stop: END,
  Interrupt: TURN_ALLOWED,
  PostCompact: [...TURN, "trigger"],
};

const DAY = 86400;
const seconds = (event: AgentEventName) => (event === "UserPromptSubmit" ? DAY : event === "Interrupt" ? 1 : 10);

/** Each event with Isoplan's one entry for it. */
export const HOOK_ENTRIES = Object.fromEntries(
  Object.entries(FIELDS).map(([event, fields]) => [
    event,
    {
      type: "mcp_tool",
      server: SERVER,
      tool: HOOK_TOOL,
      input: Object.fromEntries(fields.map((field) => [field, `\${${field}}`])),
      statusMessage: "Isoplan",
      timeout: seconds(event as AgentEventName),
      ...(event === "UserPromptSubmit" && { additionalContextLimit: 10000 }),
    } satisfies HookEntry,
  ]),
) as Record<AgentEventName, HookEntry>;
