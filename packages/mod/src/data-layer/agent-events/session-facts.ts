// A session's facts from what its coding agent's hooks told of it (session-state.ts): the session, its
// lead and subagents, who started whom, their edits, reads, waits and reports, and what each is doing.
// They keep to the same rules as the facts read off a Claude Code transcript (claude-code.ts), so the
// floor shows both alike.
//
// Left out, because only Claude Code has them here: questions, workflows, areas and open todos.

import { MAX_COPIED_FROM, type AgentFact, type Facts, type ReportFact } from "@isoplan/protocol";
import { leadId, sessionId } from "@isoplan/protocol/session-id";
import type { Attribution } from "../attribution.js";
import type { Config } from "../config.js";
import type { Where } from "../git.js";
import { iso } from "../iso-time.js";
import { addFiles, doingAt } from "../placed-files.js";
import { cutReport } from "../reports.js";
import { leadOf, type AgentState, type SessionState } from "./session-state.js";
import { matchSpawns } from "./subagents.js";
import { titleOf } from "./title.js";
import { usageOf } from "./tokens.js";
import { PATCH_TOOL } from "./tool-files.js";
import { endedInFailure } from "./turns.js";

export type FactsConfig = Pick<Config, "activeMinutes" | "idleMinutes" | "lightsOffHours" | "stalledMinutes" | "failedCallSeconds" | "touchedWindowMinutes" | "shellTools">;

/** How long a subagent stays in view after it was last heard of: while it is idle, or its edits still count towards a conflict. */
export const viewMs = (config: Pick<Config, "idleMinutes" | "touchedWindowMinutes">): number => Math.max(config.idleMinutes, config.touchedWindowMinutes) * 60000;

/** Whether the lead's turn is open now. One quiet past `stalledMinutes` isn't: its end may never be told. */
export const leadWorking = (state: SessionState, now: number, config: Pick<Config, "stalledMinutes" | "failedCallSeconds">): boolean => {
  const lead = leadOf(state);
  return lead.turn.open && now - lead.lastAt <= config.stalledMinutes * 60000 && !endedInFailure(lead, now, config, state.ready);
};

/** The facts for an office of the repo at `where`, `wasHere` saying when the session was in it; or null while there is nothing to report: no prompt yet, quiet for too long, or gone quiet without one answer. The last two don't count while it `isOpen` (ReadInput). */
export async function sessionFacts(state: SessionState, now: number, config: FactsConfig, where: Where, place: Attribution, wasHere: (at: number) => boolean, isOpen = false): Promise<Facts | null> {
  if (!state.prompted) return null;
  const idleMs = config.idleMinutes * 60000;
  const quiet = now - state.lastAt;
  if (quiet > Math.max(idleMs, config.lightsOffHours * 3600000) && !isOpen) return null;
  const lit = quiet <= idleMs;
  const main = leadOf(state);
  if (!lit && !main.tokens && !isOpen) return null;

  const { source } = state;
  const id = sessionId(source, state.id);
  const lead = leadId(source, state.id);
  const title = wasHere(state.name.at) ? titleOf(state) : null;
  const facts: Facts = {
    session: {
      id,
      source,
      lead,
      title: title ?? where.branch,
      titleFrom: title ? "source" : "branch",
      branch: where.branch,
      checkout: where.toplevel,
      lastActive: iso(state.lastAt),
      status: quiet <= config.activeMinutes * 60000 ? "active" : "idle",
      lights: lit ? "on" : "off",
      ...(state.contextWindow && { contextWindow: state.contextWindow }),
      ...(state.forkedFrom?.sessions.length && { copiedFrom: state.forkedFrom.sessions.slice(-MAX_COPIED_FROM).map((from) => sessionId(source, from)) }),
    },
    agents: [],
    edits: [],
    reads: [],
    waits: [],
    reports: [],
  };

  // With the lights off, whoever was there when the session went quiet stays.
  const from = lit ? now : state.lastAt;
  const inView = Object.values(state.agents)
    .filter((a) => a !== main && from - a.lastAt <= viewMs(config) && wasHere(a.lastAt))
    .sort((a, b) => a.firstAt - b.firstAt);
  const spawns = matchSpawns(state);
  const factId = (agent: string | null): string => (agent !== null && inView.some((a) => a.id === agent) ? sessionId(source, agent) : lead);

  for (const agent of [main, ...inView]) {
    const spawn = spawns.get(agent.id);
    const starter = agent === main ? null : (spawn?.by ?? agent.parent);
    const own = agent === main ? lead : sessionId(source, agent.id);
    const { status, since } = agent === main ? leadStatus(state, now, config) : subagentStatus(agent, state.agents[starter ?? state.id] ?? main, now, config);
    // A stalled agent keeps its last action, to show where it stopped.
    const live = status === "working" || status === "stalled";
    facts.agents.push({
      id: own,
      source,
      session: id,
      startedBy: agent === main ? null : factId(starter),
      agentType: agent.agentType,
      task: spawn && wasHere(spawn.at) ? spawn.task : null,
      status,
      statusSince: iso(since),
      lastActive: iso(agent.lastAt),
      doing: live && agent.lastCall ? await doingAt(agent.lastCall.kind, agent.lastCall, place, agent.lastAt) : null,
      usage: usageOf(agent),
    });
    if (agent !== main && live) facts.waits.push({ waiter: factId(starter), on: own, since: iso(agent.turn.openedAt) });
    // What it said last. The lead's is for its owner alone, which the server sees to.
    if (agent.answer && wasHere(agent.answer.at) && (agent === main || !live)) facts.reports.push(cutReport({ agent: own, at: iso(agent.answer.at), text: agent.answer.text } satisfies ReportFact));
    await addFiles(facts.edits, own, agent.edits, [PATCH_TOOL, ...config.shellTools], now, config, place, true);
    await addFiles(facts.reads, own, agent.reads, config.shellTools, now, config, place);
  }
  return facts;
}

type Status = { status: AgentFact["status"]; since: number };

// A lead never stalls: an open turn gone quiet is idle.
function leadStatus(state: SessionState, now: number, config: FactsConfig): Status {
  const { turn, lastAt } = leadOf(state);
  if (leadWorking(state, now, config)) return { status: "working", since: turn.openedAt };
  return { status: "idle", since: turn.open ? (turn.failedAt ?? lastAt) : turn.closedAt || lastAt };
}

// A subagent is done at the end of its turn, or has failed, and at work again if it is given more. It has stalled once
// both it and whoever started it have been quiet for `stalledMinutes`.
function subagentStatus(agent: AgentState, starter: AgentState, now: number, config: FactsConfig): Status {
  const { turn, lastAt } = agent;
  if (!turn.open) return { status: turn.closedBy === "interrupt" ? "stopped" : "done", since: turn.closedAt || lastAt };
  if (endedInFailure(agent, now, config)) return { status: "failed", since: turn.failedAt ?? lastAt };
  const stalledMs = config.stalledMinutes * 60000;
  const quietSince = Math.max(lastAt, starter.lastAt);
  return now - quietSince > stalledMs ? { status: "stalled", since: quietSince + stalledMs } : { status: "working", since: turn.openedAt };
}
