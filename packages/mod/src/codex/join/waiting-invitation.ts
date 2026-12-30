// `1` joins the multiplayer session that this session's footer offers (footer/offered-invitation.ts), and
// whatever is typed while that is on its way waits for it. Joining is the person's own to do: a number that
// a program sent (prompt/typed-by.ts) isn't this step's.

import { offerChanged } from "../footer/drawn-offer.js";
import { INVITATION_NUMBERS, offeredInvitation } from "../footer/offered-invitation.js";
import type { CodexParts } from "../parts.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import { isJoining, joinForPerson, typedWhileJoining } from "./join-for-person.js";

/** Before every other step: while a session is about to be a colleague's, nothing else is begun in it. */
export const whileJoiningStep =
  (parts: CodexParts): PromptStep =>
  (prompt) =>
    isJoining(prompt.thread) ? typedWhileJoining(parts, prompt) : null;

export const waitingInvitationStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    if (numberIn(prompt.text) !== INVITATION_NUMBERS.join || !offeredInvitation(prompt.thread) || (await prompt.typedBy()) === "program") return null;
    // Asked again, as it may have gone by now.
    const invitation = offeredInvitation(prompt.thread);
    return invitation && (offerChanged(prompt.thread) ?? joinForPerson(parts, prompt, invitation));
  };
