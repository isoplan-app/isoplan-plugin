// What the person of an owner's Codex session reads of its multiplayer session (isoplan-app#530), where it
// isn't what one in Claude Code reads (hooks/multiplayer-notes.ts): the commands are Codex's.

import type { MultiplayerFact } from "@isoplan/protocol";
import { CODEX_WORDS } from "../../agent-words.js";
import { endsOnceReachedLine, readsLine } from "../../hooks/multiplayer-notes.js";
import type { MultiplayerLeftBehindLine } from "../../multiplayer/lines.js";

const COMMAND = CODEX_WORDS.multiplayerCommand;
const END = `${COMMAND} end`;

export const HOW_TO_END_TEXT = `To end it: ${END}`;
export const HOW_TO_TEXT = `Bring in a colleague while you work: ${COMMAND} and their name or email, then what you want their view on, if anything. For example: ${COMMAND} Sam is the refund flow right`;
export const NOTHING_TO_END_TEXT = "This session isn't multiplayer, so there is nothing to end.";
export const NO_KEY_TEXT = "Isoplan is still connecting this session. Try again in a few seconds.";
/** The command came from a program, most likely the session's own agent. */
export const ONLY_THE_PERSON_TEXT = "Only this session's person can invite someone or end a multiplayer session.";
/** Codex didn't say who sent it, which is no reason to let an agent do it. */
export const WHO_TYPED_TEXT = "Isoplan can't tell in this session whether you typed that yourself, so nothing was done. You can do the same on the Isoplan floor.";
export const APP_AWAY_TEXT = "Isoplan on this computer can't be reached, so neither can your office. Try again in a moment.";
export const OFFICE_NOT_YET_TEXT = "This session isn't connected to your office yet. Try again in a few seconds.";
export const OFFICE_TOO_OLD_TEXT = "Your office needs updating before Codex can take part.";

/** What the command is answered with in a colleague's session. */
export const colleaguesSessionText = (owner: string) => `This session looks at ${owner}'s work, so nobody can be invited into it. For work of your own, open a new Codex session.`;
export const alreadyWithText = (other: string) => `This session is multiplayer with ${other} already. To end that first: ${END}`;
export const thenInviteText = (s: Pick<MultiplayerFact, "state" | "other">) => `${endsOnceReachedLine(s)} After that you can invite someone.`;

/** Who it is with, where it is, and how to end it. */
export function howItStandsText(s: MultiplayerFact): string {
  const { other } = s;
  if (s.role === "colleague") return `This session looks at ${other}'s work in a multiplayer session. ${s.state === "live" ? readsLine(s) : "It is opening."} ${HOW_TO_END_TEXT}`;
  switch (s.state) {
    case "writing":
      return `You invited ${other}, and your agent is writing them a short brief. To take it back: ${END}`;
    case "invited":
      return `You invited ${other}, who hasn't joined yet. To take it back: ${END}`;
    case "starting":
      return `${other} accepted, and their session is opening. ${HOW_TO_END_TEXT}`;
    default:
      return `This session is multiplayer with ${other}. ${readsLine(s)} ${HOW_TO_END_TEXT}`;
  }
}

/** The person went on to another session in the same window, or forked theirs: it goes on without this one, until someone ends it. */
export function leftBehindText({ session, role, state, other }: Pick<MultiplayerLeftBehindLine, "session" | "role" | "state" | "other">): string {
  const back = `To go back to it: codex resume ${session}`;
  if (role === "owner" && state !== "live") return `Your invitation to ${other} is still open, from your earlier conversation. To take it back there: ${END}. ${back}`;
  return `Your multiplayer session with ${other} stayed with your earlier conversation, and goes on. ${HOW_TO_END_TEXT}, there. ${back}`;
}
