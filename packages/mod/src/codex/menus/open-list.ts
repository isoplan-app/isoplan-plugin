// The first step a prompt is offered to: while a menu is open as a numbered list in the footer
// (`Shown.list`), a number picks from it, and the code it asks for confirms a change. Not built yet: no
// menu opens as a list.

import type { CodexParts } from "../parts.js";
import type { PromptStep } from "../prompt/step.js";

export const openListStep = (_parts: CodexParts): PromptStep => () => null;
