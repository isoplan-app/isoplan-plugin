// A take the person asked for with their own keys, done inside their prompt's hook
// (handoff/take-by-key.ts): the model's turn starts with the brief, which the person never sees, and they
// read one line. Not taken, their prompt is used up and they read why; the handover still waits.

import { takeByKey } from "../../handoff/take-by-key.js";
import type { CodexParts } from "../parts.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import { callForSession } from "../tools/session-call.js";
import { briefForLater } from "./after-esc.js";
import { readOldLists } from "./office-lists.js";

export interface AskedTake {
  code: string;
  /** The office it waits in, by its server's address or as the person named it; null asks each. */
  office: string | null;
  /** Who handed it over; "" when that isn't known. */
  from: string;
  /** What it is called, where that is known. */
  title?: string;
  /** They typed the take command, which they may in any session: a key takes only in one with no turn yet. */
  isCommand: boolean;
}

export async function takeForPerson(parts: CodexParts, { thread, folder, signal }: Pick<PersonsPrompt, "thread" | "folder" | "signal">, { code, office, from, title, isCommand }: AskedTake): Promise<Used> {
  const { shown } = thread;
  shown.doing = `Taking ${from ? `${from}'s` : "the"} handover…`;
  try {
    const made = await callForSession(parts, { session: thread.session, folder, signal });
    if ("not" in made) return { to: "person", say: made.not };
    await readOldLists(made.call, parts.log);
    const taken = await takeByKey(made.call, { code, office, from, title, waiting: true, hadTurns: !isCommand && made.hasTurns, signal });
    if (!taken.taken) return { to: "person", say: taken.line };
    if (!signal.aborted) return { to: "model", context: taken.brief, say: taken.line };
    briefForLater(parts, thread, taken.brief);
    // Codex shows nothing a stopped prompt answers.
    shown.said = taken.line;
    return { to: "person", say: taken.line };
  } finally {
    shown.doing = null;
  }
}
