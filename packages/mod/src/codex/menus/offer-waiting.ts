// The menus that open by themselves in a new session whose person has a footer of their own: before its
// first prompt goes on (first-prompt.ts), or before one is typed (waiting-tool.ts). An invitation to a
// multiplayer session comes first, as someone is waiting, with the handovers as a choice in its menu; then
// the handovers. Each is asked about once in a session.

import { takeableHandovers } from "../footer/offered-handover.js";
import { joinableInvitations } from "../footer/offered-invitation.js";
import { isJoining } from "../join/join-for-person.js";
import type { CodexParts } from "../parts.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import type { WaitingInvitation } from "../thread/shown.js";
import { nowAsked, notAsked } from "./already-asked.js";
import { alsoMenu } from "./also.js";
import { workAsForms } from "./as-forms.js";
import { handoverMenu, type HandoverMenuOptions } from "./handover-menu.js";
import { invitationMenu, type InvitationMenuOptions } from "./invitation-menu.js";
import type { OpenMenu } from "./open-menu.js";
import { HANDOVERS_LABEL } from "./text.js";

/** `used`: what became of the prompt; null when nothing did, or where Codex shows no menus. `kept`: the lines the person is to keep of them. */
export async function offerWaiting(parts: CodexParts, prompt: PersonsPrompt, { take, join }: Pick<HandoverMenuOptions, "take"> & Pick<InvitationMenuOptions, "join"> = {}): Promise<{ used: Used | null; kept: string[] }> {
  const { thread, signal } = prompt;
  const kept: string[] = [];
  const show = async (menu: OpenMenu, about: Parameters<typeof nowAsked>[1]): Promise<Used | null> => {
    const done = await workAsForms(menu, prompt);
    kept.push(...menu.kept());
    // Called off, or not shown: it is still to be asked, or said.
    if (done === "unseen" || signal.aborted) return done === "unseen" ? null : done;
    nowAsked(thread, about);
    return done;
  };
  const handovers = () => (signal.aborted ? [] : notAsked(thread, takeableHandovers(thread)));
  const showHandovers = async () => {
    const waiting = handovers();
    return waiting.length ? show(handoverMenu(parts, thread, { take }), waiting) : null;
  };
  const invitations = notAsked(thread, joinableInvitations(thread));
  let taken: Used | null = null;
  let isPicked = false;
  const picked = join && ((invitation: WaitingInvitation) => ((isPicked = true), join(invitation)));
  const also = handovers().length ? [alsoMenu(HANDOVERS_LABEL, async () => (taken = await showHandovers()))] : [];
  const used = invitations.length ? await show(invitationMenu(parts, thread, { also, join: picked }), invitations) : null;
  // Nothing was joined after all: what they typed goes on, with why beside it.
  if (used?.to === "person" && used !== taken && !isJoining(thread)) return { used: { to: "on", say: used.say }, kept };
  return { used: used ?? (isPicked ? null : await showHandovers()), kept };
}
