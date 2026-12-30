// Asks Isoplan's app to join a multiplayer session in this very session (multiplayer/join-from-session.ts),
// until it is known what came of it. An accept that went out stands, so an app that starts again meanwhile,
// as it does with each update, is asked again once it has the session: the office answers the same accept
// again as it did the first time.

import type { MultiplayerStart } from "@isoplan/protocol";
import type { PipeAnswer } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";

/** What it joined, or in words for the person why it didn't. */
export type Joined = { start: MultiplayerStart } | { why: string };

const AGAIN_MS = 500;
/** Longer than an app takes that is being replaced, or a computer that was asleep. */
const APP_AWAY_MS = 10 * 60_000;

const APP_GONE_TEXT = "Isoplan on this computer stopped answering, so it isn't known whether you joined. Open a new Codex session: Isoplan offers the invitation there if it still waits.";

export async function askToJoin(parts: Pick<CodexParts, "askApp">, thread: Thread, folder: string, { server, id }: Pick<WaitingInvitation, "server" | "id">): Promise<Joined> {
  /** An app that didn't answer may have sent it. */
  let mayBeOut = false;
  for (let away = Date.now(); Date.now() - away < APP_AWAY_MS; await new Promise((resolve) => setTimeout(resolve, AGAIN_MS))) {
    // An app that has just started gives the session a new key with the session's link.
    if (thread.shown.app !== "up" || thread.settingsKey === null) continue;
    const request = { do: "answer-invitation", server, personKey: thread.settingsKey, multiplayer: id, answer: "accept", here: true, ...(mayBeOut && { again: true }) };
    const said = await parts.askApp<PipeAnswer>({ type: "multiplayer", session: thread.session, cwd: folder, request }, "answer");
    if (typeof said !== "string") return said.answer.start ? { start: said.answer.start } : { why: said.answer.text };
    if (said === "refused") [away, mayBeOut] = [Date.now(), true];
  }
  return { why: APP_GONE_TEXT };
}
