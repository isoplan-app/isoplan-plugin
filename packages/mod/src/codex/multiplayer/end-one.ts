// Ends a multiplayer session from this session, or takes its invitation back: for its person alone, whose
// menu or command it is. It answers with what they are told.

import { endedHereLine, endsOnceReachedLine, notEndedLine } from "../../hooks/multiplayer-notes.js";
import { unanswered } from "../../hooks/multiplayer-state.js";
import { endedHere, endKey, setEndedHere } from "../ended-here.js";
import type { Told } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import { endedText } from "../runner-link/ended-text.js";
import type { Thread } from "../thread/thread.js";
import { askOffice } from "./ask-office.js";
import type { InOffice } from "./open-here.js";
import { tellNoMoreOf } from "./tell-person.js";
import { NO_KEY_TEXT } from "./words.js";

const ENDING_TEXT = "Ending the multiplayer session…";
const TAKING_BACK_TEXT = "Taking the invitation back…";

export async function endOne(parts: Pick<CodexParts, "askApp" | "config">, thread: Thread, fact: InOffice): Promise<string> {
  const { shown } = thread;
  if (thread.settingsKey === null) return NO_KEY_TEXT;
  const before = endedHere(shown, fact.id);
  const doing = unanswered(fact) ? TAKING_BACK_TEXT : ENDING_TEXT;
  shown.doing = doing;
  setEndedHere(shown, fact.id, "asked");
  try {
    const told = await ask(parts, thread, fact);
    // One that waits for the office goes on waiting, whatever came of asking again.
    setEndedHere(shown, fact.id, told.failed ? (before === "held" ? before : null) : told.held ? "held" : "ended");
    // They may have joined while the invitation was being taken back.
    const now = [...shown.multiplayer.values()].flat().find(({ id, state }) => id === fact.id && state !== "ended") ?? fact;
    if (told.failed) return notEndedLine(now, told.text);
    tellNoMoreOf(thread, fact.id);
    if (told.held) return endsOnceReachedLine(now);
    return unanswered(now) ? endedHereLine(now) : endedText({ role: now.role, other: now.other });
  } finally {
    if (shown.doing === doing) shown.doing = null;
  }
}

/** Asks once more for an end that waits for its office, of an app that may not know of it: what the person is told once it ended, null when it hasn't, or they were told. */
export async function endAgain(parts: Pick<CodexParts, "askApp" | "config">, thread: Thread, fact: InOffice): Promise<string | null> {
  const { shown } = thread;
  const told = await ask(parts, thread, fact);
  // The office's own word of it may have come first.
  if (told.failed || told.held || endedHere(shown, fact.id) !== "held") return null;
  setEndedHere(shown, fact.id, "ended");
  tellNoMoreOf(thread, fact.id);
  return unanswered(fact) ? endedHereLine(fact) : endedText({ role: fact.role, other: fact.other });
}

async function ask(parts: Pick<CodexParts, "askApp" | "config">, thread: Thread, { id, server }: InOffice): Promise<Told> {
  const signal = AbortSignal.timeout((await parts.config()).codexMenuWaitSeconds * 1000);
  return askOffice(parts, thread, { do: "end", key: endKey(thread.shown, id), personKey: thread.settingsKey ?? "", server, multiplayer: id }, signal);
}
