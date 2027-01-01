// What a hook answers Codex, as the JSON Codex reads in the tool's text:
//
// - `additionalContext` goes to the model alone, with the prompt or the tool's result.
// - `systemMessage` is a line for the person alone. Codex writes only "Hook" before it, so it names Isoplan.
// - `decision: "block"` ends a prompt with no turn, showing the person its reason under "Blocked by hook", so it names Isoplan too. On a Stop it is the
//   other way round: the turn goes on, with the reason as what the model is told, and the person sees it too.

import type { AgentEventName } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer } from "../../pipe/pipe.js";

/** Nothing to say: what every hook answers when Isoplan can't be reached, or something went wrong. */
export const NOTHING = "{}";

/** The person's prompt is used up. */
export const usedUp = (say: string): string => JSON.stringify({ decision: "block", reason: named(say) });

/** The agent's call isn't run. The model is told why, and Codex shows the person the same. */
export const refusedCall = (why: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } });

/** Each line with whose it is, but one that says so itself, or that is indented or only a link, which goes with the one above it. */
const named = (notice: string) => notice.split("\n").map((line) => (/^(Isoplan\b|\s|https?:\/\/\S+$)/.test(line) ? line : `Isoplan · ${line}`)).join("\n");

/** What Isoplan's app had to say back to `event`. */
export function hookAnswer(event: AgentEventName, { context, notice, hold }: AgentAnswer): string {
  const shown = notice && { systemMessage: named(notice) };
  if (event === "Stop" && hold) return JSON.stringify({ decision: "block", reason: hold, ...shown });
  return JSON.stringify({
    ...shown,
    // Codex has a place for it on these two.
    ...(context && (event === "UserPromptSubmit" || event === "PostToolUse") && { hookSpecificOutput: { hookEventName: event, additionalContext: context } }),
  });
}
