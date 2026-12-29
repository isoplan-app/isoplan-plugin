// Asks an office something about this session's multiplayer session, through Isoplan's app, which checks it
// for secrets and passes it on (multiplayer/send.ts). One that can't reach the office now waits on this
// computer until it can (`held`).

import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { PipeAnswer, Told } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";

const NOT_REACHED = "Isoplan on this computer can't be reached now, so nothing was sent. Try again in a minute.";
/** The app may have done it: it stopped before it said so. */
const NOT_ANSWERED = "Isoplan on this computer stopped before it answered, so it isn't known whether this was sent. Try again in a minute.";
const CALLED_OFF = "This was stopped before Isoplan answered, so it isn't known whether it was sent.";

export async function askOffice(parts: Pick<CodexParts, "askApp">, { session, folder }: Pick<Thread, "session" | "folder">, request: MultiplayerRequest, signal?: AbortSignal): Promise<Told> {
  const said = await parts.askApp<PipeAnswer>({ type: "multiplayer", session, cwd: folder ?? "", request }, "answer", signal);
  if (typeof said !== "string") return said.answer as Told;
  return { text: said === "unreachable" ? NOT_REACHED : said === "refused" ? NOT_ANSWERED : CALLED_OFF, failed: true };
}
