// The first step a prompt is offered to: what the person types while they look at one of Isoplan's menus,
// or at the handover their footer offers. In order: an open list has it (as-list.ts); then the number of a
// choice for the waiting handover (handover-choices.ts); then a first prompt, before which a person with a
// footer of their own is shown the handover that waits (first-prompt.ts).

import type { CodexParts } from "../parts.js";
import type { PromptStep } from "../prompt/step.js";
import { listStep } from "./as-list.js";
import { firstPromptStep } from "./first-prompt.js";
import { handoverChoiceStep } from "./handover-choices.js";

export const openListStep = (parts: CodexParts): PromptStep => {
  const steps = [listStep(parts), handoverChoiceStep(parts), firstPromptStep(parts)];
  return async (prompt) => {
    for (const step of steps) {
      const used = await step(prompt);
      if (used) return used;
    }
    return null;
  };
};
