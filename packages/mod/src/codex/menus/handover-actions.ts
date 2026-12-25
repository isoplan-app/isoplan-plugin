// What a pick about a waiting handover has Isoplan's app do: reject it, through its office, or hide it
// until later in every session on this computer. Each answers with what the person is told of it. Taking
// one is take/'s.

import { REJECTING_TEXT } from "../../band/handover-menu-text.js";
import type { RemindLaterChoice } from "../../band/remind-later.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import type { ToApp } from "../runner-link/ask-app.js";
import type { Thread } from "../thread/thread.js";
import { COULDNT_REJECT_TEXT, COULDNT_REMIND_TEXT } from "./text.js";

async function ask({ askApp, config }: CodexParts, thread: Thread, message: ToApp, instead: string): Promise<string> {
  // Asked by a session it hasn't, the app answers in words that aren't for people.
  if (thread.shown.app !== "up") return instead;
  const { codexMenuWaitSeconds } = await config();
  const said = await askApp<PipeAnswer>({ ...message, session: thread.session }, "answer", AbortSignal.timeout(codexMenuWaitSeconds * 1000));
  return typeof said === "string" ? instead : said.answer.text;
}

export async function rejectHandover(parts: CodexParts, thread: Thread, id: string): Promise<string> {
  thread.shown.doing = REJECTING_TEXT;
  try {
    return await ask(parts, thread, { type: "reject", id }, COULDNT_REJECT_TEXT);
  } finally {
    thread.shown.doing = null;
  }
}

export const remindLater = (parts: CodexParts, thread: Thread, id: string, choice: RemindLaterChoice, now = Date.now()): Promise<string> =>
  ask(parts, thread, { type: "remind-later", ids: [id], until: choice.until(now) }, COULDNT_REMIND_TEXT);
