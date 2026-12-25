// `2` or `3` typed alone about the handover the footer offers (offered.ts): when to be reminded of it,
// and whether to reject it, as Isoplan's menus ask it. `1`, which takes it, is left to
// take/waiting-handover.ts, the step after this one. In a session whose footer was never read the person
// was offered no number, so theirs means something else.

import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { handoverMenu } from "./handover-menu.js";
import { offeredHandover } from "./offered.js";
import { showMenu } from "./show-menu.js";
import { HANDOVER_LIST_TEXT } from "./text.js";

export const handoverChoiceStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const number = numberIn(prompt.text);
    const offered = (number === 2 || number === 3) && prompt.thread.readAt !== null ? offeredHandover(prompt.thread) : null;
    const at = number === 2 && offered?.canRemindLater ? "later" : number === 3 && offered?.canReject ? "reject" : null;
    if (!at || (await prompt.typedBy()) === "program") return null;
    return showMenu(parts, prompt, handoverMenu(parts, prompt.thread, { at }), { inFooter: HANDOVER_LIST_TEXT });
  };
