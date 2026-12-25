// The second step a prompt is offered to: with a handover waiting that this session can take, `1` takes
// it, and `2` and `3` do what the footer says beside them. Not built yet: the number goes to the model.

import type { CodexParts } from "../parts.js";
import type { PromptStep } from "../prompt/step.js";

export const waitingHandoverStep = (_parts: CodexParts): PromptStep => () => null;
