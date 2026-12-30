// Codex gives some of its models a tool, `send_input`, that writes to any agent of the session. Written to
// the session's own thread, by its lead or a subagent, it comes back as a prompt that Codex's hooks tell in
// the same way as one its person typed: it could end their multiplayer session, invite someone, or say for
// them what they want on a colleague's message. No agent does what only a person may (ADR 0020), so that
// call isn't run, in any session. Where it went through all the same, typed-by.ts knows such a prompt by the
// session's transcript, unless it was a subagent's.
//
// The newer models' own tool for it, `send_message`, never comes back as a prompt.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";

/** Its hooks' name for it has that of the tool's group before it. */
const TOOL = "send_input";
/** Codex reads an id with or without its hyphens, in braces, and in capitals. */
const idIn = (target: string) => target.toLowerCase().replace(/urn:uuid:|[^0-9a-f]/g, "");

/** Why the call isn't run, for the agent and the person both; null for any other. */
export function writesToItself({ session, data }: Extract<AgentEvent, { event: "PreToolUse" }>): string | null {
  const target = (data.tool_input as { target?: unknown } | null)?.target;
  if (!data.tool_name.endsWith(TOOL) || typeof target !== "string" || idIn(target) !== idIn(session)) return null;
  return "Isoplan: not sent, since it would come to this session as if its person had typed it. Say it in your answer instead, or ask them.";
}
