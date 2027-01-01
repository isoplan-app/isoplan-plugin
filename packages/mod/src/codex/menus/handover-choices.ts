// `2` or `3` typed alone about the handover the footer offers (footer/offered-handover.ts): when to be
// reminded of it, and whether to reject it, as Isoplan's menus ask it. `1`, which takes it, is left to
// take/waiting-handover.ts, the step after this one.

import { offerChanged } from "../footer/drawn-offer.js";
import { HANDOVER_NUMBERS, offeredHandover } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { handoverMenu } from "./handover-menu.js";
import { showMenu } from "./show-menu.js";
import { HANDOVER_LIST_TEXT } from "./text.js";

export const handoverChoiceStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const number = numberIn(prompt.text);
    const { remindLater, reject } = HANDOVER_NUMBERS;
    const offered = number === remindLater || number === reject ? offeredHandover(prompt.thread) : null;
    const at = number === remindLater && offered?.canRemindLater ? "later" : number === reject && offered?.canReject ? "reject" : null;
    if (!at || (await prompt.typedBy()) === "program") return null;
    return offerChanged(prompt.thread) ?? showMenu(parts, prompt, handoverMenu(parts, prompt.thread, { at }), { inFooter: HANDOVER_LIST_TEXT });
  };
