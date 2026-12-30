// Asks Isoplan's app to join a multiplayer session in this very session (multiplayer/join-from-session.ts),
// until it is known what came of it. An accept that went out stands, so an app that starts again meanwhile,
// as it does with each update, is asked again once it has the session: the office answers the same accept
// again as it did the first time.
//
// It isn't tried for ever: the person may stop it, this computer may be taken off the office, and after a
// set time it is given up. The office may have taken the accept all the same, so the session's part in it is
// ended there then, however long that takes, and the invitation isn't offered in this session again.

import type { MultiplayerStart } from "@isoplan/protocol";
import type { PipeAnswer } from "../../pipe/pipe.js";
import { setEndedHere } from "../ended-here.js";
import { theirs } from "../footer/flow.js";
import { hideInvitation } from "../footer/offered-invitation.js";
import type { CodexParts } from "../parts.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";

/** What it joined, or in words for the person why it didn't. */
export type Joined = { start: MultiplayerStart } | { why: string };

export interface Asking {
  joined: Promise<Joined>;
  /** Gives it up; nothing once it is known what came of it. */
  stop(): void;
}

const AGAIN_MS = 500;
const again = () => new Promise((resolve) => setTimeout(resolve, AGAIN_MS));

const goesOn = ({ repo }: WaitingInvitation) => `This session goes on as usual. To join after all, open a new Codex session in ${theirs(repo, Infinity)}.`;
const stoppedText = (invitation: WaitingInvitation) => `You're not joining ${theirs(invitation.from, Infinity)} any more. ${goesOn(invitation)}`;
const noAnswerText = (invitation: WaitingInvitation) => `${theirs(invitation.from, Infinity)}'s office didn't answer, so Isoplan stopped trying to join. ${goesOn(invitation)}`;
const unpairedText = ({ from }: WaitingInvitation) => `You haven't joined ${theirs(from, Infinity)}: this computer isn't connected to their office any more. This session goes on as usual.`;

/** `mostMs`: after how long it is given up. */
export function askToJoin({ askApp }: Pick<CodexParts, "askApp">, thread: Thread, folder: string, invitation: WaitingInvitation, mostMs: number): Asking {
  const { server, id } = invitation;
  const stopped = new AbortController();
  let why = "";
  const stop = (text: string) => {
    why ||= text;
    stopped.abort();
  };
  const ask = async (request: object, signal?: AbortSignal) => {
    // An app that has just started gives the session a new key with the session's link.
    if (thread.shown.app !== "up" || thread.settingsKey === null) return "unreachable";
    const said = await askApp<PipeAnswer>({ type: "multiplayer", session: thread.session, cwd: folder, request: { ...request, server, personKey: thread.settingsKey, multiplayer: id } }, "answer", signal);
    return typeof said === "string" ? said : said.answer;
  };

  async function join(): Promise<Joined> {
    /** An app that didn't answer may have sent it. */
    let mayBeOut = false;
    for (; !stopped.signal.aborted; await again()) {
      const said = await ask({ do: "answer-invitation", answer: "accept", here: true, ...(mayBeOut && { again: true }) }, stopped.signal);
      if (typeof said !== "string") return said.start ? { start: said.start } : { why: said.text };
      mayBeOut ||= said !== "unreachable";
    }
    hideInvitation(thread, id, Infinity);
    // Should the office say that it was joined, or that it ended, that is no news to the person.
    setEndedHere(thread.shown, id, "ended");
    if (mayBeOut) void endIt();
    return { why };
  }
  async function endIt(): Promise<void> {
    while (typeof (await ask({ do: "stop-joining" })) === "string") await again();
  }

  const until = Date.now() + mostMs;
  const look = setInterval(() => {
    if (thread.shown.offices.get(server)?.state === "pairing") stop(unpairedText(invitation));
    else if (Date.now() > until) stop(noAnswerText(invitation));
  }, AGAIN_MS);
  return { joined: join().finally(() => clearInterval(look)), stop: () => stop(stoppedText(invitation)) };
}
