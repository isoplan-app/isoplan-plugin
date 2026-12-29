// Tells a session's person something that came with nothing they typed: in the footer at once, and in the
// conversation with the next hook that shows a line (hook-tool/agent-event-tool.ts), where it stays, and
// where someone with a footer of their own reads it. Once it is there, the footer lets go of it.

import type { Thread } from "../thread/thread.js";

export function tellPerson({ shown, toSay }: Pick<Thread, "shown" | "toSay">, text: string): void {
  shown.said = text;
  if (!toSay.includes(text)) toSay.push(text);
}
