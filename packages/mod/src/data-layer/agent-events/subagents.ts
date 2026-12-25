// Which call started which subagent, and which one a call stopped. Codex says neither side by name: a call that starts one is
// answered with the work's name (or, from its older tool, the new agent's id), and the new agent's own
// events carry only its id. What there is to go by, surest first:
// - the id in the call's answer;
// - who started it, which the end of each of its turns tells: the transcript named there is its starter's;
// - the order: a new agent's first event comes just after the call that started it has answered.
// Nothing of the instructions given is kept, since they are a prompt (ADR 0004).

import type { AgentState, SessionState, Spawn } from "./session-state.js";
import { stopsAgent, stopsThoseUnder } from "./tool-files.js";

const MAX_SPAWNS = 200;

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** An agent called a tool that starts another. */
export function spawnCalled(state: SessionState, by: string, id: string, input: unknown, at: number): void {
  if (state.spawns.some((s) => s.id === id)) return;
  const task = input && typeof input === "object" ? text((input as { task_name?: unknown }).task_name) : null;
  state.spawns.push({ id, by, at, task, done: false, agent: null });
  if (state.spawns.length > MAX_SPAWNS) state.spawns.splice(0, state.spawns.length - MAX_SPAWNS);
}

/** That call answered. */
export function spawnAnswered(state: SessionState, id: string, answer: unknown): void {
  const spawn = state.spawns.find((s) => s.id === id);
  if (!spawn) return;
  spawn.done = true;
  spawn.agent = text(parsed(answer)?.agent_id) ?? spawn.agent;
}

function parsed(answer: unknown): Record<string, unknown> | null {
  let value = answer;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/**
 * The subagents that a call of `tool` by the agent `by` stopped, once it has answered: Codex sends no hook
 * of their own for it, and none at all for a call that stopped nobody. It names one by its id, or by the
 * name of its work, from the caller down (`tests`, `tests/unit`) or from the lead (`/root/tests`).
 */
export function stoppedBy(state: SessionState, by: string, tool: string, input: unknown): AgentState[] {
  const target = stopsAgent(tool) && input && typeof input === "object" ? text((input as { target?: unknown }).target) : null;
  if (!target) return [];
  const spawns = matchSpawns(state);
  const startedBy = (id: string) => Object.values(state.agents).filter((a) => a.id !== state.id && (spawns.get(a.id)?.by ?? a.parent) === id);
  let named = state.agents[target];
  if (!named) {
    const [root, ...rest] = target.split("/");
    const names = root === "" ? rest.slice(1) : [root, ...rest];
    named = state.agents[root === "" ? state.id : by];
    for (const name of names) named = named && startedBy(named.id).findLast((a) => spawns.get(a.id)?.task === name);
  }
  if (!named || named.id === state.id || named.id === by) return [];
  const stopped = [named];
  if (stopsThoseUnder(tool)) for (const agent of stopped) stopped.push(...startedBy(agent.id).filter((a) => !stopped.includes(a)));
  return stopped;
}

/** The thread a Codex transcript is of, from its file's name; null when it names none. */
export const threadOfTranscript = (path: string | null): string | null => /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl[^\\/]*$/i.exec(path ?? "")?.[1]?.toLowerCase() ?? null;

/** Each subagent's call, by the subagent's bare id; one whose call isn't known is left out. */
export function matchSpawns(state: SessionState): Map<string, Spawn> {
  const matched = new Map<string, Spawn>();
  const free = new Set(state.spawns);
  const give = (agent: AgentState, spawn: Spawn | undefined) => {
    if (!spawn) return;
    matched.set(agent.id, spawn);
    free.delete(spawn);
  };
  const subagents = Object.values(state.agents)
    .filter((a) => a.id !== state.id)
    .sort((a, b) => a.firstAt - b.firstAt);
  for (const agent of subagents) give(agent, state.spawns.find((s) => s.agent === agent.id));
  // An unanswered call may have been refused, so an answered one goes first. One that names another
  // agent is that agent's, seen or not.
  const earliest = (agent: AgentState, by: string | null) => {
    const fits = [...free].filter((s) => s.agent === null && s.at <= agent.firstAt && s.by !== agent.id && (by === null || s.by === by));
    return fits.find((s) => s.done) ?? fits[0];
  };
  for (const agent of subagents) if (agent.parent && !matched.has(agent.id)) give(agent, earliest(agent, agent.parent));
  for (const agent of subagents) if (!agent.parent && !matched.has(agent.id)) give(agent, earliest(agent, null));
  return matched;
}
