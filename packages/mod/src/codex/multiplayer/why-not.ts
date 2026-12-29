// Whether an office can take this session as a multiplayer one, as far as this process knows, and in words
// why none can. An office that can says so with its first state, which comes a moment after the session's
// first prompt went to the model, so a session whose first prompt is the command is given that moment.

import { CODEX_WORDS } from "../../agent-words.js";
import { notConnectedSentence } from "../../connect/not-connected.js";
import type { Thread } from "../thread/thread.js";
import { APP_AWAY_TEXT, NO_KEY_TEXT, OFFICE_NOT_YET_TEXT, OFFICE_TOO_OLD_TEXT } from "./words.js";

export const officesThatCan = ({ shown }: Pick<Thread, "shown">): string[] => [...shown.multiplayer.keys()];

const LOOK_MS = 100;

/** Null once an office can and the session has its key, which may take until `ms` from now. */
export async function whyNot(thread: Pick<Thread, "shown" | "settingsKey">, ms: number, signal: AbortSignal): Promise<string | null> {
  const { shown } = thread;
  const can = () => officesThatCan(thread).length > 0 && thread.settingsKey !== null;
  for (const until = Date.now() + ms; !can() && shown.isConnected !== false && Date.now() < until && !signal.aborted; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  if (can()) return null;
  if (shown.isConnected === false) return notConnectedSentence(CODEX_WORDS);
  if (shown.app !== "up" && shown.app !== "connecting") return APP_AWAY_TEXT;
  if (officesThatCan(thread).length) return NO_KEY_TEXT;
  // An office from before Codex takes none of its sessions, and says of this one that it doesn't.
  return [...shown.offices.values()].some(({ state }) => state === "connected" || state === "source-not-taken") ? OFFICE_TOO_OLD_TEXT : OFFICE_NOT_YET_TEXT;
}
