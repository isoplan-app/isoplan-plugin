// What the runner keeps of a session its coding agent tells of through hooks (isoplan-app#489). There
// is no transcript to read again, so this is the only record: it is saved after every event
// (saved-state.ts) and holds plain JSON alone. Folded by take-event.ts, read by session-facts.ts.

import type { AgentFact } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { Touch } from "../placed-files.js";
import type { ForkedFrom } from "./event.js";
import type { PromptStart } from "./prompt-names.js";

/** The version of the saved form: one saved as another version isn't read. */
export const STATE_VERSION = 1;

/** How a turn ended: the agent finished, the person stopped it, or Isoplan used up a prompt typed into it, such as one that opens a menu, which ends it too. */
export type EndedBy = "stop" | "interrupt" | "isoplan";

/** An agent's turn (turns.ts). */
export interface TurnState {
  id: string | null;
  open: boolean;
  /** When it opened. */
  openedAt: number;
  /** When the last one closed; 0 before any has. */
  closedAt: number;
  closedBy: EndedBy | null;
  /** When a model call of the open turn failed that nothing has followed since; null otherwise. */
  failedAt: number | null;
  /** The turns that ended lately, oldest first, so a late or repeated event of one doesn't open it again. */
  ended: { id: string; at: number; by: EndedBy }[];
}

export interface Tally {
  input: number;
  cacheWrite: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

/** An agent's tokens (tokens.ts), summed over its model calls. */
export interface TokenState {
  model: string;
  /** The prompt of its newest call. */
  context: number;
  at: number;
  totals: Tally;
  /** Of `totals`, the calls whose prompt was over 100,000 tokens. */
  over100k: Tally;
}

/** What an agent's last tool call has it doing. */
export interface LastCall {
  kind: NonNullable<AgentFact["doing"]>["kind"];
  file: string | null;
  /** The folder a shell command's programs last ran in. */
  dir?: string;
  cwd: string;
  at: number;
}

export interface AgentState {
  /** Its bare id: the session's own for the lead. */
  id: string;
  firstAt: number;
  lastAt: number;
  agentType: string | null;
  /** The bare id of the agent that started it, once that is known for certain (subagents.ts). */
  parent: string | null;
  turn: TurnState;
  /** Null before its last call and after one that shows as nothing. */
  lastCall: LastCall | null;
  edits: Touch[];
  reads: Touch[];
  tokens: TokenState | null;
  /** The tool calls and the model calls counted lately, so one told twice counts once. */
  calls: string[];
  requests: string[];
  /** Its context was replaced by a summary at least once. */
  compacted: boolean;
  /** What it said at the end of its last turn that said something. */
  answer: { text: string; at: number } | null;
}

/** One call that starts a subagent. The new agent's own events don't name it (subagents.ts). */
export interface Spawn {
  /** The tool call's id. */
  id: string;
  /** The bare id of the agent that made it. */
  by: string;
  at: number;
  /** The short name it gives the work, never the instructions. */
  task: string | null;
  /** The call has answered, so it started one. */
  done: boolean;
  /** The bare id of the agent it started, where the answer says it. */
  agent: string | null;
}

/** The name the coding agent gives the session, and what a person typed, to tell the two apart (title.ts). */
export interface NameState {
  current: string | null;
  /** When that was first seen. */
  at: number;
  /** Another name was seen before it. */
  isReplacement: boolean;
  /** When the agent told of the session's start, and when its lead was first sent a prompt that is known here; null until they are. */
  startedAt: number | null;
  firstPromptAt: number | null;
  /** The start of each prompt, for telling whether a name is one (prompt-names.ts). Never sent. */
  prompts: PromptStart[];
}

/** A note for one of the session's agents that isn't in front of it yet (runner/agent-notes.ts). */
export interface WaitingNote {
  id: string;
  /** The bare id of the agent it is for. */
  agent: string;
  /** One short plain sentence: all the person sees of it. Null for a quiet note, of which they see nothing: the agent is neither held nor started for it, and has it with its next tool call or prompt. */
  line: string | null;
  /** The note as the agent reads it; `line` itself for one with nothing more to say. */
  text: string;
  /** What the agent is told of notes of this kind, once before those that go together: whose words they are, say. */
  heading?: string;
  at: number;
  /** What it is about, for one that may come again: it is told once. Saved with the session's state, so never anyone's words. */
  key?: string;
  /** False for one that an agent with nothing to do isn't started for. */
  starts?: false;
  /** False for one that a turn isn't held at its end for. */
  holds?: false;
  /** What its person did themselves, on the office's floor: the agent is started for it also after they stopped its turn. */
  fromItsPerson?: true;
  /** It has words that may not stay on this computer (ADR 0004): it is in no file, so whoever gave it gives it again once Isoplan's app has started again. */
  isNeverSaved?: true;
  /** Its `key` isn't kept once it was told: there are too many of its kind to remember, and whoever gives them hears that they were told. */
  mayComeAgain?: true;
  /** How the agent was asked to look, if it was: its turn was held at its end, or `line` was queued as its next prompt. */
  asked: "held" | "queued" | null;
}

export interface NotesState {
  /** Oldest first. */
  waiting: WaitingNote[];
  /** The lines queued as prompts that haven't come back as one. */
  queued: string[];
  /** The `key` of those told lately, oldest first; absent before the first. */
  told?: string[];
}

export interface SessionState {
  v: typeof STATE_VERSION;
  source: Source;
  /** Its bare id. */
  id: string;
  /** Its start was seen here, and it began with nothing in it: it wasn't resumed or forked from another. */
  fromStart: boolean;
  /** Whose conversations it holds, for one that began as a copy; absent for any other. */
  forkedFrom?: ForkedFrom;
  /** A person's prompt has been accepted: from then on it is reported. */
  prompted: boolean;
  /** The session's folder; null until an event names it. */
  folder: string | null;
  /** When it was last named, and the folders before it, each with when the session had left it, oldest first (folders.ts). */
  folderAt: number;
  left: { folder: string; at: number }[];
  lastAt: number;
  name: NameState;
  /** Its model's context window in tokens; null until the agent shows it. */
  contextWindow: number | null;
  /** Whether the agent shows tokens used in it, which it does from the first answer on; null until it is known. */
  used: boolean | null;
  /** Whether its footer said that it takes a prompt now, no turn of its lead running, and when it was last read; null until it does. */
  ready: { is: boolean; at: number } | null;
  agents: Record<string, AgentState>;
  spawns: Spawn[];
  /** The files its lead changed with the agent's own editing tool, absolute, newest last: a handover is made from where the newest is. */
  edited: string[];
  notes: NotesState;
}

export const newSession = (source: Source, id: string, at: number): SessionState => ({
  v: STATE_VERSION,
  source,
  id,
  fromStart: false,
  prompted: false,
  folder: null,
  folderAt: 0,
  left: [],
  lastAt: at,
  name: { current: null, at: 0, isReplacement: false, startedAt: null, firstPromptAt: null, prompts: [] },
  contextWindow: null,
  used: null,
  ready: null,
  agents: { [id]: newAgent(id, at) },
  spawns: [],
  edited: [],
  notes: { waiting: [], queued: [] },
});

export const newAgent = (id: string, at: number): AgentState => ({
  id,
  firstAt: at,
  lastAt: at,
  agentType: null,
  parent: null,
  turn: { id: null, open: false, openedAt: at, closedAt: 0, closedBy: null, failedAt: null, ended: [] },
  lastCall: null,
  edits: [],
  reads: [],
  tokens: null,
  calls: [],
  requests: [],
  compacted: false,
  answer: null,
});

/** The session's lead: the agent the person talks to. */
export const leadOf = (state: SessionState): AgentState => state.agents[state.id]!;

/** Adds `id` to the newest `max` of `seen`; false when it is there already. */
export function firstTime(seen: string[], id: string, max = 200): boolean {
  if (seen.includes(id)) return false;
  seen.push(id);
  if (seen.length > max) seen.splice(0, seen.length - max);
  return true;
}
