// What a coding agent's hooks tell the runner (isoplan-app#489): one event per hook call, sent down
// the runner's pipe as an `agent-event` (pipe/pipe.ts) by the agent's Isoplan MCP server. An agent
// other than Claude Code is reported from these, since the runner reads no transcript of its.
//
// The names and fields are the agent's own, as Codex 0.180.0 sends them, so a recorded payload is an
// event's `data` as it stands. Only fields Codex always sends are here: a hook whose input names one
// that is missing fails where the person sees it. `null` is what Codex sends for one it has nothing
// for. `session_id` and `hook_event_name` are the event's own `session` and `event`.
//
// Things the names don't say:
// - A tool that fails, is refused or is interrupted has a PreToolUse and may have no PostToolUse, though
//   it may have changed files. PostToolUse doesn't say whether a command succeeded.
// - SubagentStop comes at the end of each turn of a subagent, not once at its end; one given more work
//   has another, with no second SubagentStart.
// - A turn the person stops ends with Interrupt and no Stop.
// - SessionStart comes with the first prompt, just before its UserPromptSubmit, not as the agent opens.
// - There is no event for a session's end: Codex can't call an MCP server from that hook.
// - The same event can come twice. tool_use_id, response_id and turn_id say which are the same.

import type { Source } from "@isoplan/protocol/session-id";

/** What every event but SessionStart has. */
interface InTurn {
  /** Codex's own transcript of the thread; on SubagentStop, of the agent that started it. Null for a session that keeps none. */
  transcript_path: string | null;
  /** The session's folder; on PreToolUse and PostToolUse the folder that call runs in, which a path in it is relative to. */
  cwd: string;
  model: string;
  turn_id: string;
}

interface WithPermissions extends InTurn {
  permission_mode: string;
}

interface ToolCall extends WithPermissions {
  /** `apply_patch` for an edit. `Bash` for any shell command, PowerShell's on Windows too. */
  tool_name: string;
  /** Its shape is the tool's own: `{ command }` for the two above, with the patch or the command. */
  tool_input: unknown;
  tool_use_id: string;
}

interface TurnEnd extends WithPermissions {
  /** This turn goes on because an earlier Stop hook said so. */
  stop_hook_active: boolean;
  last_assistant_message: string | null;
}

/** One model call's tokens. `input_tokens` counts the cached ones too, and `output_tokens` the reasoning. */
export interface AgentTokenUsage {
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  total_tokens: number;
}

/** The sessions that one which began as a copy holds the conversation of. */
export interface ForkedFrom {
  /** Their bare ids, the one it was made from last. */
  sessions: string[];
  /** False when there may be more, which couldn't be read: of a copy, that it isn't known what is in it. */
  isAll: boolean;
}

export const isForkedFrom = (from: unknown): from is ForkedFrom => {
  const { sessions, isAll } = (from ?? {}) as { [K in keyof ForkedFrom]?: unknown };
  return Array.isArray(sessions) && sessions.every((session) => typeof session === "string") && typeof isAll === "boolean";
};

/** Each event's `data`, by its name. */
export interface AgentEventData {
  SessionStart: Omit<WithPermissions, "turn_id"> & {
    /** `startup`, `resume` or `compact` (the same session goes on), `clear` or `fork` (a new one, under a new id). `/new` is a `startup`. */
    source: string;
  };
  UserPromptSubmit: WithPermissions & { prompt: string };
  PreToolUse: ToolCall;
  PostToolUse: ToolCall & { tool_response: unknown };
  /** After each model call. */
  PostModelRequest: InTurn & {
    thread_id: string;
    /** `sampling` for the agent's work, `foreground_compaction` for a compaction. */
    kind: string;
    request_id: string;
    attempt_number: number;
    status: string;
    error: unknown;
    token_usage: AgentTokenUsage | null;
    /** The same call told again has the same one. */
    response_id: string | null;
  };
  SubagentStart: WithPermissions & { agent_id: string; agent_type: string };
  SubagentStop: TurnEnd & { agent_id: string; agent_type: string; agent_transcript_path: string | null };
  Stop: TurnEnd;
  Interrupt: WithPermissions & {
    /** Never Codex's: Isoplan used up a prompt typed into the turn, and that ended it (codex/hook-tool/running-turn.ts). */
    usedUp?: true;
  };
  PostCompact: InTurn & { trigger: string };
}

export type AgentEventName = keyof AgentEventData;

/** Who an event is from, and when. */
interface From {
  source: Source;
  /** The session's bare id: its lead's, whichever of its agents the event is from. */
  session: string;
  /**
   * The bare id of the agent the event is from: `session` itself for the lead, else a subagent's.
   * A UserPromptSubmit is the person's only when the two are equal: what a lead's model tells a
   * subagent can come as one too, and must never pick from a menu or take a handover.
   */
  thread: string;
  /** When the hook ran, in ms. */
  at: number;
  /** Never the agent's: whose conversations the session holds, for one that began as a copy (codex/interface/origin.ts). With the first event of its lead's that a process tells. */
  forkedFrom?: ForkedFrom;
}

/** One event: `data` is the one its `event` names. */
export type AgentEvent = { [Name in AgentEventName]: From & { event: Name; data: AgentEventData[Name] } }[AgentEventName];

// Every name, so one added above and not here doesn't compile.
const NAMES: Record<AgentEventName, true> = {
  SessionStart: true,
  UserPromptSubmit: true,
  PreToolUse: true,
  PostToolUse: true,
  PostModelRequest: true,
  SubagentStart: true,
  SubagentStop: true,
  Stop: true,
  Interrupt: true,
  PostCompact: true,
};

/** Whether it is an event the runner takes. */
export const isAgentEventName = (name: unknown): name is AgentEventName => typeof name === "string" && Object.hasOwn(NAMES, name);
