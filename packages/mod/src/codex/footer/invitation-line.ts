// The invitations to a multiplayer session in the footer: the one this session can join, with the number
// to type for each thing to do with it, or where one that it can't join can be joined.

import { REMIND_LATER_LABEL, SUMMARY_LABEL } from "../../band/handover-menu-text.js";
import { DECLINE_LABEL, JOIN_LABEL } from "../../multiplayer/menu-words.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { theirs, together, type Piece } from "./flow.js";
import { key, NAME_COLUMNS, thenEnter, TITLE_COLUMNS } from "./keys.js";
import { INVITATION_NUMBERS, joinableInvitations, offeredInvitation, waitingInvitations } from "./offered-invitation.js";

const invites = ({ from }: WaitingInvitation) => `${theirs(from, NAME_COLUMNS)} invites you`;
/** What to do about it, while something is to be done before it can be joined here. */
export const toJoinText = (invitation: WaitingInvitation) => `${invites(invitation)}: to join,`;

export function invitationPieces(thread: Thread): Piece[] {
  const offered = offeredInvitation(thread);
  const joinable = joinableInvitations(thread);
  const invitation = offered ?? joinable[0];
  if (!invitation) return elsewherePieces(thread);
  const { page, title } = invitation;
  const text = `${invites(invitation)} · ${theirs(title, TITLE_COLUMNS)}${joinable.length > 1 ? ` · 1 of ${joinable.length}` : ""}`;
  if (!offered) return [{ text, shorter: invites(invitation), isMust: true }];
  return [
    { text, shorter: invites(invitation), isMust: true },
    key(INVITATION_NUMBERS.join, JOIN_LABEL),
    ...(thread.shown.remindChoices.length ? [key(INVITATION_NUMBERS.remindLater, REMIND_LATER_LABEL)] : []),
    key(INVITATION_NUMBERS.decline, DECLINE_LABEL),
    thenEnter(),
    ...(page && /^https?:/.test(page) ? [{ text: together(SUMMARY_LABEL), elements: [{ type: "link" as const, props: { href: page }, children: [together(SUMMARY_LABEL)] }] }] : []),
  ];
}

// The first is always there: whoever sent it is waiting. In a session that joined one, its person isn't sent to another.
function elsewherePieces(thread: Thread): Piece[] {
  if (thread.shown.colleagueOf !== null) return [];
  return waitingInvitations(thread).map((invitation, i): Piece => {
    const where = `: open a new Codex session in ${theirs(invitation.repo, NAME_COLUMNS)} to join`;
    const shorter = invites(invitation) + where;
    const text = `${invites(invitation)} · ${theirs(invitation.title, TITLE_COLUMNS)}${where}`;
    return i === 0 ? { text, shorter, isMust: true } : { text, shorter, canBeCut: true, keeps: invites(invitation) };
  });
}
