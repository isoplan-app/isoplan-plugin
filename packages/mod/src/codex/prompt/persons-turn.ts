// Whether a session's person has a part in the turn that runs: they began it, or typed into it since. What
// their agent says for them, such as a message to a multiplayer session's owner, asks here first, since
// Isoplan starts turns of its own for what an agent should hear (runner/agent-notes.ts).

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { Thread } from "../thread/thread.js";
import { beganBy, typedBy } from "./typed-by.js";

type Prompt = Extract<AgentEvent, { event: "UserPromptSubmit" }>;

interface Turn {
  /** The first prompt in it, or the first this process saw. */
  began: Prompt;
  /** Those that came since. A program's always has a turn of its own, so each is the person's, but one that the agent wrote itself. */
  added: Prompt[];
}

const turns = new WeakMap<Thread, Turn>();

/** A prompt in the session's own thread that goes on to the model; the same one may be told twice. */
export function promptWent(thread: Thread, prompt: Prompt): void {
  const turn = turns.get(thread);
  if (turn?.began.data.turn_id !== prompt.data.turn_id) turns.set(thread, { began: prompt, added: [] });
  else if (turn.began !== prompt) turn.added.push(prompt);
}

/** Where Codex doesn't say who began it, one that began with a line of Isoplan's own isn't theirs. */
export async function isPersonsTurn(thread: Thread): Promise<boolean> {
  const turn = turns.get(thread);
  if (!turn) return true;
  for (const { thread: to, data } of turn.added) if ((await typedBy(data.transcript_path, data.turn_id, { thread: to, text: data.prompt })) !== "program") return true;
  const { transcript_path: transcript, turn_id: id, prompt } = turn.began.data;
  const by = await beganBy(transcript, id);
  return by === "unknown" ? !prompt.startsWith("Isoplan: ") : by === "person";
}
