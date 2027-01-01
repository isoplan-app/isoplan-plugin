// What a pick about an invitation to a multiplayer session does, but for joining, which is join/'s. Each
// answers with what the person is told of it once it was done.

import type { RemindLaterChoice } from "../../band/remind-later.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import { theirs } from "../footer/flow.js";
import { hideInvitation } from "../footer/offered-invitation.js";
import type { CodexParts } from "../parts.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { NOT_READY_TEXT, remindText } from "./text.js";
import { whenText } from "./when-reminded.js";

const DECLINING_TEXT = "Declining…";
const COULDNT_DECLINE_TEXT = "The invitation couldn't be declined: Isoplan on this computer can't be reached. Try again in a moment, or decline it on the floor.";

const named = ({ from, title }: WaitingInvitation) => `${theirs(from, Infinity)}'s invitation · ${theirs(title, Infinity)}`;

export async function declineInvitation({ askApp, config }: CodexParts, thread: Thread, invitation: WaitingInvitation): Promise<string> {
  const { shown, settingsKey: personKey, session } = thread;
  if (personKey === null) return NOT_READY_TEXT;
  const { server, id, from } = invitation;
  shown.doing = DECLINING_TEXT;
  try {
    const request = { do: "answer-invitation", server, personKey, multiplayer: id, answer: "decline" };
    const said = await askApp<PipeAnswer>({ type: "multiplayer", session, cwd: thread.folder ?? "", request }, "answer", AbortSignal.timeout((await config()).codexMenuWaitSeconds * 1000));
    if (typeof said === "string") return COULDNT_DECLINE_TEXT;
    if (said.answer.failed) return said.answer.text;
    // The office takes it off its list in a moment.
    hideInvitation(thread, id, Infinity);
    return `Declined ${named(invitation)}. ${theirs(from, Infinity)} will be told.`;
  } finally {
    shown.doing = null;
  }
}

/** In this session: each new one offers it until it is answered. */
export function remindOfInvitation(thread: Thread, invitation: WaitingInvitation, choice: RemindLaterChoice, now = Date.now()): string {
  const until = choice.until(now);
  hideInvitation(thread, invitation.id, until);
  return remindText(named(invitation), `here ${whenText(until, now)}`);
}
