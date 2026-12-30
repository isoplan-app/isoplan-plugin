// `1` joins the multiplayer session that this session's footer offers (footer/offered-invitation.ts), and
// whatever is typed while that is on its way waits for it. Joining is the person's own to do: a number that
// a program sent (prompt/typed-by.ts) isn't this step's.
//
// Picked in a menu that opened before anything was typed (menus/waiting-tool.ts), it is joined with the
// session's first prompt, whatever that says and whoever sent it: only then is it known to be a new session.

import { offerChanged } from "../footer/drawn-offer.js";
import { INVITATION_NUMBERS, offeredInvitation } from "../footer/offered-invitation.js";
import type { CodexParts } from "../parts.js";
import { listStep } from "../menus/as-list.js";
import { isEndOf } from "../multiplayer/command.js";
import { commandIn, numberIn, type CommandName } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { isJoining, joinForPerson, typedWhileJoining } from "./join-for-person.js";

const picked = new WeakMap<Thread, WaitingInvitation>();

/** The person picked to join it, with no prompt there. */
export const joinWithNextPrompt = (thread: Thread, invitation: WaitingInvitation): void => void picked.set(thread, invitation);

/** What changes nothing of the session, so it needn't wait. */
const OF_THE_PERSONS = new Set<CommandName>(["settings", "people", "repos", "connect", "menu"]);
function goesAhead(text: string): boolean {
  const command = commandIn(text);
  // How it stands, and stopping it.
  return command !== null && (OF_THE_PERSONS.has(command.name) || (command.name === "multiplayer" && (!command.args || isEndOf(command.args))));
}

/** Before every other step: while a session is about to be a colleague's, nothing else is begun in it. */
export const whileJoiningStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    // An open menu has what is typed.
    if (isJoining(prompt.thread)) return (await listStep(parts)(prompt)) ?? (goesAhead(prompt.text) ? null : typedWhileJoining(parts, prompt));
    const invitation = picked.get(prompt.thread);
    picked.delete(prompt.thread);
    return invitation ? joinForPerson(parts, prompt, invitation) : null;
  };

export const waitingInvitationStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    if (numberIn(prompt.text) !== INVITATION_NUMBERS.join || !offeredInvitation(prompt.thread) || (await prompt.typedBy()) === "program") return null;
    // Asked again, as it may have gone by now.
    const invitation = offeredInvitation(prompt.thread);
    return invitation && (offerChanged(prompt.thread) ?? joinForPerson(parts, prompt, invitation));
  };
