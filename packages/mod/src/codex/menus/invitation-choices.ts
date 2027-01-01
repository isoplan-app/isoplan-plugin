// `2` or `3` typed alone about the invitation the footer offers (footer/offered-invitation.ts): when to be
// reminded of it, and whether to decline it. `1`, which joins, is join/waiting-invitation.ts's.

import { offerChanged } from "../footer/drawn-offer.js";
import { INVITATION_NUMBERS, offeredInvitation } from "../footer/offered-invitation.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { invitationMenu } from "./invitation-menu.js";
import { showMenu } from "./show-menu.js";
import { HANDOVER_LIST_TEXT } from "./text.js";

export const invitationChoiceStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const { thread } = prompt;
    const number = numberIn(prompt.text);
    const { remindLater, decline } = INVITATION_NUMBERS;
    const at = number === remindLater && thread.shown.remindChoices.length ? "later" : number === decline ? "decline" : null;
    if (!at || !offeredInvitation(thread) || (await prompt.typedBy()) === "program") return null;
    return offerChanged(thread) ?? showMenu(parts, prompt, invitationMenu(parts, thread, { at }), { inFooter: HANDOVER_LIST_TEXT });
  };
