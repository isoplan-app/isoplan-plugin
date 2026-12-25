// The second step a prompt is offered to: `1` takes the handover this session's footer offers
// (footer/offered-handover.ts). Any other number, and one typed while none is offered, isn't this step's.

import { HANDOVER_NUMBERS, offeredHandover } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { takeForPerson } from "./take-for-person.js";

export const waitingHandoverStep =
  (parts: CodexParts): PromptStep =>
  (prompt) => {
    const handover = numberIn(prompt.text) === HANDOVER_NUMBERS.take ? offeredHandover(prompt.thread)?.handover : undefined;
    return handover ? takeForPerson(parts, prompt, { code: handover.code, office: handover.server, from: handover.from, isCommand: false }) : null;
  };
