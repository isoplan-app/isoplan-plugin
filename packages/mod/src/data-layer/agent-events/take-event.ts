// One event of a coding agent's hooks, folded into what is known of its session (session-state.ts).
// Events come over connections of their own, so one may be told twice, or after one that came later;
// each part says how it stands that.

import { MAX_REPORT_LENGTH } from "@isoplan/protocol";
import type { Config } from "../config.js";
import type { Touch } from "../placed-files.js";
import { cutReport } from "../reports.js";
import type { AgentEvent, ForkedFrom } from "./event.js";
import { inFolder } from "./folders.js";
import { firstTime, newAgent, type AgentState, type EndedBy, type SessionState } from "./session-state.js";
import { spawnAnswered, spawnCalled, stoppedBy, threadOfTranscript } from "./subagents.js";
import { rememberPrompt, startSeen } from "./title.js";
import { addTokens } from "./tokens.js";
import { PATCH_TOOL, startsAgent, toolFiles, type ToolMachine } from "./tool-files.js";
import { callFailed, turnEnds, turnGoesOn } from "./turns.js";

// More than enough to find the newest that is still in the session's repo.
const MAX_EDITED = 200;

export type TakeConfig = Pick<Config, "shellTools" | "touchedWindowMinutes">;

/** Folds `event` into `state`, the session it names. With `goesOn`, a Stop doesn't end the turn: it is answered with something for the agent to do. */
export function takeEvent(state: SessionState, event: AgentEvent, config: TakeConfig, machine: ToolMachine, goesOn = false): void {
  const { at } = event;
  // SubagentStart and SubagentStop are about the agent they name, which is the thread they come from.
  const id = event.event === "SubagentStart" || event.event === "SubagentStop" ? event.data.agent_id : event.thread;
  const agent = (state.agents[id] ??= newAgent(id, at));
  const lead = agent.id === state.id;
  state.lastAt = Math.max(state.lastAt, at);
  agent.firstAt = Math.min(agent.firstAt, at);
  agent.lastAt = Math.max(agent.lastAt, at);
  // The person's prompt has gone to the model once its lead does anything in a turn: the prompt's own
  // event may have been lost, with Isoplan's app starting again just then.
  if (lead && event.event !== "SessionStart" && event.event !== "PostCompact") state.prompted = true;

  if (lead && event.forkedFrom) originRead(state, event.forkedFrom);

  switch (event.event) {
    case "SessionStart":
      if (event.data.source === "compact") agent.compacted = true;
      // A session resumed, or forked from another, had prompts this record doesn't hold.
      else if (lead && !state.prompted) {
        state.fromStart = event.data.source === "startup" || event.data.source === "clear";
        startSeen(state.name, at);
      }
      if (lead) inFolder(state, event.data.cwd, at);
      break;
    case "UserPromptSubmit":
      // What one agent tells another comes as a prompt too, and could be named after as well.
      rememberPrompt(state.name, event.data.prompt, lead ? at : null);
      if (lead) inFolder(state, event.data.cwd, at);
      working(agent, event.data.turn_id, at);
      break;
    case "PreToolUse":
      working(agent, event.data.turn_id, at);
      toolCalled(state, agent, event.data, at, config, machine);
      break;
    case "PostToolUse":
      if (startsAgent(event.data.tool_name)) spawnAnswered(state, event.data.tool_use_id, event.data.tool_response);
      for (const stopped of stoppedBy(state, agent.id, event.data.tool_name, event.data.tool_input)) if (stopped.turn.open && stopped.turn.id && at >= stopped.turn.openedAt) ended(stopped, { turn_id: stopped.turn.id }, at, "interrupt");
      // One still running as a model call failed says nothing of what became of the turn.
      if (agent.turn.failedAt === null) working(agent, event.data.turn_id, at);
      break;
    case "PostModelRequest":
      addTokens(agent, event.data, at);
      // A compaction the person asks for is a model call of its own, with no end told after it.
      if (event.data.kind === "foreground_compaction") break;
      working(agent, event.data.turn_id, at);
      if (event.data.status === "failed") callFailed(agent.turn, event.data.turn_id, at);
      break;
    case "SubagentStart":
      agent.agentType = typeOf(event.data.agent_type);
      working(agent, event.data.turn_id, at);
      break;
    case "SubagentStop":
      agent.agentType = typeOf(event.data.agent_type);
      agent.parent = parentOf(agent, event.data.transcript_path);
      ended(agent, event.data, at, "stop");
      break;
    case "Stop":
      if (lead) inFolder(state, event.data.cwd, at);
      if (goesOn) working(agent, event.data.turn_id, at);
      else ended(agent, event.data, at, "stop");
      break;
    case "Interrupt":
      ended(agent, event.data, at, event.data.usedUp ? "isoplan" : "interrupt");
      break;
    case "PostCompact":
      agent.compacted = true;
      break;
  }
}

/** Keeps what was read of a copy's origin, which doesn't change: unless it is less than is known. */
export function originRead(state: SessionState, origin: ForkedFrom): void {
  if (origin.isAll || !state.forkedFrom?.isAll) state.forkedFrom = origin;
}

/**
 * Lets go of what no fact can show any more: the files and reply of an agent last heard of over `viewMs`
 * before the session's newest event. Its tokens stay, and it is whole again with its next turn.
 */
export function forgetOutOfView(state: SessionState, viewMs: number): void {
  for (const agent of Object.values(state.agents)) {
    if (agent.id === state.id || state.lastAt - agent.lastAt <= viewMs) continue;
    Object.assign(agent, { edits: [], reads: [], answer: null, lastCall: null });
  }
}

function working(agent: AgentState, turn: string, at: number): void {
  // What it did last turn isn't what it is doing in this one.
  if (turnGoesOn(agent.turn, turn, at)) agent.lastCall = null;
}

function ended(agent: AgentState, data: { turn_id: string; last_assistant_message?: string | null }, at: number, by: EndedBy): void {
  if (!turnEnds(agent.turn, data.turn_id, at, by)) return;
  agent.lastCall = null;
  const said = data.last_assistant_message;
  if (typeof said !== "string" || !said.trim()) return;
  // Kept no longer than it would be sent.
  agent.answer = { text: said.length > MAX_REPORT_LENGTH ? cutReport({ agent: agent.id, at: "", text: said }).text : said, at };
}

function toolCalled(state: SessionState, agent: AgentState, call: { tool_name: string; tool_input: unknown; tool_use_id: string; cwd: string }, at: number, config: TakeConfig, machine: ToolMachine): void {
  if (!firstTime(agent.calls, call.tool_use_id)) return;
  if (startsAgent(call.tool_name)) spawnCalled(state, agent.id, call.tool_use_id, call.tool_input, at);
  const cwd = call.cwd || state.folder;
  if (!cwd) return;
  const { writes, reads, doing } = toolFiles(call.tool_name, call.tool_input, cwd, config, machine);
  const touch = (path: string): Touch => ({ at, cwd, name: call.tool_name, path });
  const since = at - config.touchedWindowMinutes * 60000;
  agent.edits = [...agent.edits.filter((t) => t.at >= since), ...writes.map(touch)];
  agent.reads = [...agent.reads.filter((t) => t.at >= since), ...reads.map(touch)];
  if (!agent.lastCall || at >= agent.lastCall.at) agent.lastCall = doing && { ...doing, at };
  if (agent.id === state.id && call.tool_name === PATCH_TOOL) state.edited = [...state.edited.filter((f) => !writes.includes(f)), ...writes].slice(-MAX_EDITED);
}

// Codex calls an agent of no kind in particular "default", which says nothing about it.
const typeOf = (type: string): string | null => (typeof type === "string" && type && type !== "default" ? type : null);

function parentOf(agent: AgentState, transcript: string | null): string | null {
  const thread = threadOfTranscript(transcript);
  return thread && thread !== agent.id ? thread : agent.parent;
}
