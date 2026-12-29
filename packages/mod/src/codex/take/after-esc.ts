// A take the person stopped with Esc after the office had already given the handover: the session has it
// and its branch, but the brief had nobody to go to, since Codex drops what a stopped call answers. It
// goes to the agent with the person's next message, or its own next tool call.

import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";

const OPENING = "prompts/taken-after-esc.md";

/** `opening`: the prompt that says what happened, for a join (join/join-for-person.ts), which the person can stop in the same way. */
export function briefForLater({ plugin }: Pick<CodexParts, "plugin">, thread: Thread, brief: string, opening = OPENING): void {
  thread.owed.push(`${plugin.text(opening).trim()}\n\n${brief}`);
  // It has work in it now, so no other handover is offered or taken here by a key.
  thread.isPrompted = true;
}
