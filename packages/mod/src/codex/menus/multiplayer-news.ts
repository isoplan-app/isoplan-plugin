// What Isoplan's footer would say of multiplayer sessions that a person with a footer of their own must
// hear of (instead-of-footer.ts): that someone invites them, with what to type, and that theirs ended.

import { CODEX_WORDS } from "../../agent-words.js";
import { endedHere } from "../ended-here.js";
import { theirs } from "../footer/flow.js";
import { waitingInvitations } from "../footer/offered-invitation.js";
import { commandIn } from "../prompt/for-isoplan.js";
import type { PersonsPrompt } from "../prompt/step.js";
import { endedText } from "../runner-link/ended-text.js";
import type { WaitingInvitation } from "../thread/shown.js";
import { notAsked } from "./already-asked.js";

// Always of a new session: their prompt goes on, so this one has something asked of it by the time they read this.
const invitesText = ({ from, title, repo }: WaitingInvitation) => `${theirs(from, Infinity)} invites you · ${theirs(title, Infinity)}: to join, open a new Codex session in ${theirs(repo, Infinity)} and type ${CODEX_WORDS.menuCommand} there`;

export function multiplayerNews({ thread, text }: Pick<PersonsPrompt, "thread" | "text">): string[] {
  const { shown } = thread;
  // Isoplan's own menu has shown them, asked for or by itself, and a session that joined one isn't sent to another.
  const invitations = commandIn(text) || shown.colleagueOf !== null ? [] : notAsked(thread, waitingInvitations(thread)).map(invitesText);
  const ended = [...shown.multiplayer.values()].flat().filter((fact) => fact.role === "colleague" && fact.state === "ended" && fact.news && !endedHere(shown, fact.id));
  return [...invitations, ...ended.map(endedText)];
}
