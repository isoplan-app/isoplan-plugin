// Whether an agent is at work: its turn opens with a prompt and closes when it finishes or the person
// stops it. Three things keep that from being the whole rule:
// - A turn goes on after its end, under the same id, when a hook at its end holds it, ours or another
//   tool's; and a subagent given more work has a new turn with no prompt to show for it. So a model
//   call or a tool call of a turn that isn't open opens it.
// - Events come one by one over connections of their own, and may come twice or late. One of a turn that
//   has ended, no newer than its end, says nothing. Nothing of a turn the person stopped, or that ended as
//   Isoplan used a prompt typed into it, opens it again.
// - A turn ends too when a model call fails for good, and no hook tells that end. That the call failed is
//   told, but it is told of one that is made again as well. So the turn is over once nothing has followed
//   for longer than the agent waits before it tries again, or sooner when its footer says so.

import type { Config } from "../config.js";
import type { AgentState, EndedBy, SessionState, TurnState } from "./session-state.js";

const MAX_ENDED = 20;

/** Something only an agent at work does, in the turn `id`. Returns true when that opened a turn. */
export function turnGoesOn(turn: TurnState, id: string, at: number): boolean {
  if (turn.open && turn.id === id) {
    if (turn.failedAt !== null && at > turn.failedAt) turn.failedAt = null;
    return false;
  }
  const ended = turn.ended.find((e) => e.id === id);
  if (ended && (ended.by !== "stop" || at <= ended.at)) return false;
  // One older than what is known to have happened since.
  if (at < (turn.open ? turn.openedAt : turn.closedAt)) return false;
  turn.id = id;
  turn.open = true;
  turn.openedAt = at;
  turn.failedAt = null;
  return true;
}

/** A model call of the turn `id` failed. */
export function callFailed(turn: TurnState, id: string, at: number): void {
  if (turn.open && turn.id === id && at >= turn.openedAt) turn.failedAt = at;
}

/** Whether `agent`'s open turn ended with the model call that failed last. `ready` is what the session's footer says of its lead. */
export function endedInFailure({ turn, lastAt }: AgentState, now: number, { failedCallSeconds }: Pick<Config, "failedCallSeconds">, ready: SessionState["ready"] = null): boolean {
  if (!turn.open || turn.failedAt === null) return false;
  if (ready?.is && ready.at > lastAt) return true;
  return now - Math.max(lastAt, ready && !ready.is ? ready.at : 0) > failedCallSeconds * 1000;
}

/** Whether a turn of any of the session's agents is open, and has told of itself within `idleMinutes`. */
export const isAtWork = (state: SessionState, now: number, config: Pick<Config, "failedCallSeconds" | "idleMinutes">): boolean =>
  Object.values(state.agents).some((agent) => agent.turn.open && now - agent.lastAt <= config.idleMinutes * 60000 && !endedInFailure(agent, now, config, agent.id === state.id ? state.ready : null));

/** The turn `id` ended. Returns false when it had ended already, or a newer turn is open. */
export function turnEnds(turn: TurnState, id: string, at: number, by: EndedBy): boolean {
  const before = turn.ended.find((e) => e.id === id);
  if (before && at <= before.at) return false;
  if (before) Object.assign(before, { at, by });
  else turn.ended.push({ id, at, by });
  if (turn.ended.length > MAX_ENDED) turn.ended.splice(0, turn.ended.length - MAX_ENDED);
  if (turn.open && turn.id !== id && at < turn.openedAt) return false;
  if (!turn.open && at < turn.closedAt) return false;
  turn.id = id;
  turn.open = false;
  turn.closedAt = at;
  turn.closedBy = by;
  turn.failedAt = null;
  return true;
}
