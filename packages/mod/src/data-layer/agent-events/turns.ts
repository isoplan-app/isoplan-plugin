// Whether an agent is at work: its turn opens with a prompt and closes when it finishes or the person
// stops it. Two things keep that from being the whole rule:
// - A turn goes on after its end, under the same id, when a hook at its end holds it, ours or another
//   tool's; and a subagent given more work has a new turn with no prompt to show for it. So a model
//   call or a tool call of a turn that isn't open opens it.
// - Events come one by one over connections of their own, and may come twice or late. One of a turn that
//   has ended, no newer than its end, says nothing. Nothing of a turn the person stopped opens it again.

import type { TurnState } from "./session-state.js";

const MAX_ENDED = 20;

/** Something only an agent at work does, in the turn `id`. Returns true when that opened a turn. */
export function turnGoesOn(turn: TurnState, id: string, at: number): boolean {
  if (turn.open && turn.id === id) return false;
  const ended = turn.ended.find((e) => e.id === id);
  if (ended && (ended.by === "interrupt" || at <= ended.at)) return false;
  // One older than what is known to have happened since.
  if (at < (turn.open ? turn.openedAt : turn.closedAt)) return false;
  turn.id = id;
  turn.open = true;
  turn.openedAt = at;
  return true;
}

/** The turn `id` ended. Returns false when it had ended already, or a newer turn is open. */
export function turnEnds(turn: TurnState, id: string, at: number, by: "stop" | "interrupt"): boolean {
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
  return true;
}
