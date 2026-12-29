// What the tools of an owner's agent in a multiplayer session have in common (isoplan-app#530): each is one
// request to an office, made in the session's own thread. A subagent's process knows nothing of what its
// session is part of, and what a colleague is told is for the one that has the whole conversation.

import type { ToolAnswer, ToolCall } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { NO_SESSION } from "./session-call.js";

const LEADS_ALONE = "Only the session's own agent does this, not a subagent. Say in your answer what it should tell them, and why.";

export const refused = (text: string): ToolAnswer => ({ text, failed: true });

export async function inLeadsThread(parts: Pick<CodexParts, "threads">, { thread, session }: Pick<ToolCall, "thread" | "session">, work: (thread: Thread) => Promise<ToolAnswer>): Promise<ToolAnswer> {
  if (!thread || !session) return refused(NO_SESSION);
  return thread === session ? work(parts.threads.of(thread)) : refused(LEADS_ALONE);
}
