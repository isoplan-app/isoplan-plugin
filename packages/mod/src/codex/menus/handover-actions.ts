// What a pick about a waiting handover has Isoplan's app do: reject it, through its office, or hide it
// until later in every session on this computer. Each answers with what the person is told of it, which in
// Codex is all they get, so it says what was done once it was. Taking one is take/'s.

import { REJECTING_TEXT } from "../../band/handover-menu-text.js";
import type { RemindLaterChoice } from "../../band/remind-later.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import { theirs } from "../footer/flow.js";
import type { CodexParts } from "../parts.js";
import type { ToApp } from "../runner-link/ask-app.js";
import { waitingHandovers } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { COULDNT_REJECT_TEXT, COULDNT_REMIND_TEXT, rejectedText, rejectingStillText, remindText } from "./text.js";
import { whenText } from "./when-reminded.js";

const LOOK_MS = 50;

const waitMs = async ({ config }: CodexParts) => (await config()).codexMenuWaitSeconds * 1000;
const waitingOf = ({ shown }: Thread, id: string) => waitingHandovers(shown).find((handover) => handover.id === id);

/** Why the app didn't do it, for the person; null when it is on it. */
async function ask(parts: CodexParts, thread: Thread, message: ToApp, instead: string): Promise<string | null> {
  // Asked by a session it hasn't, the app answers in words that aren't for people.
  if (thread.shown.app !== "up") return instead;
  const said = await parts.askApp<PipeAnswer>({ ...message, session: thread.session }, "answer", AbortSignal.timeout(await waitMs(parts)));
  return typeof said === "string" ? instead : said.answer.failed ? said.answer.text : null;
}

/** `Sam's handover · Fix the login`, as a take's line has it. */
function named(thread: Thread, id: string): { what: string; from: string } {
  const handover = waitingOf(thread, id);
  const from = handover ? theirs(handover.from, Infinity) : "";
  const whose = from ? `${from}'s handover` : "the handover";
  return { what: handover?.title ? `${whose} · ${theirs(handover.title, Infinity)}` : whose, from: from || "Whoever made it" };
}

export async function rejectHandover(parts: CodexParts, thread: Thread, id: string): Promise<string> {
  const { what, from } = named(thread, id);
  thread.shown.doing = REJECTING_TEXT;
  try {
    const why = await ask(parts, thread, { type: "reject", id }, COULDNT_REJECT_TEXT);
    if (why !== null) return why;
    // The office answers by telling this computer again what waits.
    for (const end = Date.now() + (await waitMs(parts)); waitingOf(thread, id); await new Promise((r) => setTimeout(r, LOOK_MS))) if (Date.now() >= end) return rejectingStillText(what);
    return rejectedText(what, from);
  } finally {
    thread.shown.doing = null;
  }
}

export async function remindLater(parts: CodexParts, thread: Thread, id: string, choice: RemindLaterChoice, now = Date.now()): Promise<string> {
  const { what } = named(thread, id);
  const until = choice.until(now);
  return (await ask(parts, thread, { type: "remind-later", ids: [id], until }, COULDNT_REMIND_TEXT)) ?? remindText(what, whenText(until, now));
}
