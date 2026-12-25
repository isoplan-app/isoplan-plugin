// A take the person stopped with Esc after the office had already given the handover: the session has it
// and its branch, but the brief had nobody to go to, since Codex drops what a stopped call answers. It
// goes to the agent with the person's next message, or its own next tool call.

import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";

const OPENING = "prompts/taken-after-esc.md";

export function briefForLater({ plugin }: Pick<CodexParts, "plugin">, thread: Thread, brief: string): void {
  thread.owed.push(`${plugin.text(OPENING).trim()}\n\n${brief}`);
  // It has work in it now, so no other handover is offered or taken here by a key.
  thread.isPrompted = true;
}
