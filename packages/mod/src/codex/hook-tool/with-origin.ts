// Adds to the first event told of a session whose conversations it holds, when it began as a copy
// (interface/origin.ts): Isoplan's app writes a copy of a private session down before it answers, and the
// agent goes on once it has. Any event of the lead's will do, since the start's own hook may never have
// run: the person may have approved Isoplan's hooks later.

import type { AgentEvent, ForkedFrom } from "../../data-layer/agent-events/event.js";
import type { OriginOf } from "../interface/origin.js";

export function withOrigin(originOf: OriginOf): (event: AgentEvent) => Promise<AgentEvent> {
  const sessions = new Map<string, { origin: Promise<ForkedFrom | null>; isTold: boolean }>();
  return async (event) => {
    // A subagent's thread is a copy of its lead's, where it is one, and in the same session. An interrupt's hook has a second in all.
    if (event.thread !== event.session || event.event === "Interrupt") return event;
    let known = sessions.get(event.session);
    if (!known) {
      const saysFork = event.event === "SessionStart" && event.data.source === "fork";
      sessions.set(event.session, (known = { origin: originOf(event.session, { transcript: event.data.transcript_path, saysFork }), isTold: false }));
    }
    const forkedFrom = await known.origin;
    if (!forkedFrom || known.isTold) return event;
    known.isTold = true;
    return { ...event, forkedFrom };
  };
}
