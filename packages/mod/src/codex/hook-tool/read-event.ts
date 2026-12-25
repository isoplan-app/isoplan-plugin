// A hook's arguments (hook-entries.ts) as the event Isoplan's app takes. The names are Codex's own, so
// what it sends goes on as it is; only who and what it is from is checked and moved out of it.

import { isAgentEventName, type AgentEvent } from "../../data-layer/agent-events/event.js";

/** The event, from the thread that ran the hook; null when the arguments aren't a hook's. */
export function readEvent(args: Record<string, unknown>, thread: string | null, at: number): AgentEvent | null {
  const { session_id: session, hook_event_name: event, ...data } = args;
  if (!thread || typeof session !== "string" || !session || !isAgentEventName(event)) return null;
  return { source: "codex", session, thread, at, event, data } as unknown as AgentEvent;
}
