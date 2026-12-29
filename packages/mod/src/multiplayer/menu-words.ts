// The words for what a person does with an invitation to a multiplayer session, or with the one they are
// in (isoplan-app#530), wherever they do it: in Claude Code's band (hooks/multiplayer-band.ts) and in
// Codex's footer and menus.

/** In a session that is open: Claude Code opens one of its own, and says where. */
export const JOIN_LABEL = "Join";
export const DECLINE_LABEL = "Decline";
export const KEEP_INVITATION_LABEL = "No, keep it";
export const CONFIRM_DECLINE_LABEL = "Yes, decline";
/** An invitation nobody has answered. */
export const TAKE_BACK_LABEL = "Take it back";
export const END_LABEL = "End it";
export const KEEP_SESSION_LABEL = "No, keep it going";
export const CONFIRM_END_LABEL = "Yes, end it";

export const declineQuestion = (from: string) => `Decline ${from}'s invitation?`;
export const remindOfInvitationQuestion = (from: string) => `Remind you of ${from}'s invitation in:`;
export const endQuestion = (other: string) => `End the multiplayer session with ${other}?`;
export const END_DETAIL = "It ends for both of you, and can't be started again: it takes a new invitation.";
