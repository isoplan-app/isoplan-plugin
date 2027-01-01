// The second step a prompt is offered to: `1` takes the handover this session's footer offers
// (footer/offered-handover.ts). Any other number, and one typed while none is offered, isn't this step's;
// nor is one that a program sent (prompt/typed-by.ts), such as another agent that queued it here: taking a
// handover is its person's to do. Accept on a handover's page sends the take command, never a number.

import { offerChanged } from "../footer/drawn-offer.js";
import { HANDOVER_NUMBERS, offeredHandover } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { takeForPerson } from "./take-for-person.js";

export const waitingHandoverStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    if (numberIn(prompt.text) !== HANDOVER_NUMBERS.take || !offeredHandover(prompt.thread) || (await prompt.typedBy()) === "program") return null;
    // Asked again, as it may have gone, or be on its way, by now.
    const handover = offeredHandover(prompt.thread)?.handover;
    return handover ? (offerChanged(prompt.thread) ?? takeForPerson(parts, prompt, { code: handover.code, office: handover.server, from: handover.from, title: handover.title, isCommand: false })) : null;
  };
