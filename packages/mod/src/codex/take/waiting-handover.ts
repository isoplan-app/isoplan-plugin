// The second step a prompt is offered to: `1` takes the handover this session's footer offers, the first
// that waits in its repo. Only while nothing was asked of the session yet, where a bare number can't be an
// answer to the agent; any other number, and any later one, isn't this step's.

import type { WaitingHandover } from "../../band/handover-rows.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, isLead, type Thread } from "../thread/thread.js";
import { takeForPerson } from "./take-for-person.js";

/** What the footer calls "Take it" (footer/, menus/). */
const TAKE = 1;

const takeable = (thread: Thread): WaitingHandover | undefined => (isLead(thread) && isFresh(thread) && thread.shown.doing === null ? waitingHandovers(thread.shown).find((w) => w.here) : undefined);

export const waitingHandoverStep =
  (parts: CodexParts): PromptStep =>
  (prompt) => {
    const handover = numberIn(prompt.text) === TAKE ? takeable(prompt.thread) : undefined;
    return handover ? takeForPerson(parts, prompt, { code: handover.code, office: handover.server, from: handover.from, isCommand: false }) : null;
  };
