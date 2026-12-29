// Ends a multiplayer session from this session, or takes its invitation back: for its person alone, whose
// menu or command it is. It answers with what they are told.

import { randomUUID } from "node:crypto";
import { endedHereLine, endsOnceReachedLine, notEndedLine } from "../../hooks/multiplayer-notes.js";
import { unanswered } from "../../hooks/multiplayer-state.js";
import { endedHere, setEndedHere } from "../ended-here.js";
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
  const { shown, settingsKey: personKey } = thread;
  if (personKey === null) return NO_KEY_TEXT;
  const before = endedHere(shown, fact.id);
  const doing = unanswered(fact) ? TAKING_BACK_TEXT : ENDING_TEXT;
  shown.doing = doing;
  setEndedHere(shown, fact.id, "asked");
  try {
    const signal = AbortSignal.timeout((await parts.config()).codexMenuWaitSeconds * 1000);
    const told = await askOffice(parts, thread, { do: "end", key: randomUUID(), personKey, server: fact.server, multiplayer: fact.id }, signal);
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
