// A prompt typed while the agent works joins its running turn, at its next tool call. When Isoplan uses
// such a prompt up, Codex ends that turn there and then, without a word and without a hook: so the
// person is told that their agent stopped, and Isoplan's app that the turn is over, and how: the person
// didn't stop it themselves, so what waits for their agent may start it, as after any other turn. One that
// only told the person something isn't used up then: it goes to the agent, which is told to go on.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { promptWent } from "../prompt/persons-turn.js";
import type { Thread } from "../thread/thread.js";

export const AGENT_STOPPED_TEXT = 'Your agent stopped for this: type "go on" when you want it to continue.';

/** What the agent is told of a prompt it isn't stopped for: the person was answered, and it sees what they typed. */
export const AGENT_GOES_ON_TEXT = "Isoplan: what your person just typed was for Isoplan, and Isoplan has answered it. It asks nothing of you: go on with what you were doing, and don't answer it or mention it.";

/** The turn each session's last hook was of, once something was asked of its model in it. */
const running = new WeakMap<Thread, string>();

/** A hook of the session's own thread, which goes on to the app. */
export function turnSeen(thread: Thread, seen: AgentEvent): void {
  const { event, data } = seen;
  if (seen.event === "UserPromptSubmit") promptWent(thread, seen);
  const turn = "turn_id" in data ? data.turn_id : null;
  // Stopped with Esc, while Isoplan had the prompt: Codex says that end itself.
  if (event === "Interrupt") running.delete(thread);
  else if (typeof turn === "string" && turn) running.set(thread, turn);
}

/** Whether the prompt that `event` tells of was added to a turn that runs. */
export const isAddedToTurn = (thread: Thread, { data }: Extract<AgentEvent, { event: "UserPromptSubmit" }>): boolean => running.get(thread) === data.turn_id;

/** The end to tell the app of, when the prompt `event`, used up, was added to a running turn; null when it had none. Once for each turn. */
export function endOfTurn(thread: Thread, event: Extract<AgentEvent, { event: "UserPromptSubmit" }>): AgentEvent | null {
  const { prompt, ...data } = event.data;
  if (!isAddedToTurn(thread, event)) return null;
  running.delete(thread);
  return { ...event, event: "Interrupt", data: { ...data, usedUp: true } };
}
