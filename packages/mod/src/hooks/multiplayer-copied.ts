// Whether this session is a copy of a colleague's in a multiplayer session (isoplan-app#530), which
// `--resume <id> --fork-session` and /branch make under a new id: it holds the same conversation, so it
// is read-only too. The runner says so once it has read the copy's transcript, which Claude
// Code starts with the first prompt, so that turn could edit before its word. The first call that could
// change the code waits for this instead: a script that reads the same files (multiplayer/copied-session.ts).
// Answered once for each session id, and asked only when the conversation holds an earlier turn, as every
// copy's does. A check that failed says nothing, so the call goes through and the next one asks again, up to
// TRIES times: a computer where it never works isn't slowed at every call.

import type { Host } from "./host.js";
import { cleanName } from "../multiplayer/names.js";
import { isColleagues, looksAtWorkOf } from "./multiplayer-state.js";

// The script waits two seconds at most for the transcript; this only ends one that hangs.
const TIMEOUT_MS = 10 * 1000;
// Of the newest messages: with this many, an earlier turn may be before them.
const LOOKED_AT = 50;
const TRIES = 3;

// The check for the session id this is now: the one that runs, how many failed, and whether one was answered.
let check: { session: string; running: Promise<void> | null; failed: number; answered: boolean } | null = null;

/** Resolves once it is known whether this session is a copy of a colleague's, which it then counts as. */
export async function knowsIfCopied($: Host): Promise<void> {
  if (looksAtWorkOf() !== null) return;
  const session = await $.session.id();
  if (check?.session !== session) check = { session, running: null, failed: 0, answered: false };
  const mine = check;
  if (mine.answered || (!mine.running && mine.failed >= TRIES)) return;
  // Calls of one reply wait for the same check.
  mine.running ??= ask($, session).then((answered) => {
    mine.running = null;
    if (answered) mine.answered = true;
    else mine.failed++;
  });
  await mine.running;
}

// Whether it was answered.
async function ask($: Host, session: string): Promise<boolean> {
  if (!(await hasEarlierTurn($))) return true;
  try {
    const r = await $.process.run(["node", $.plugin.root.replace(/\\/g, "/") + "/dist/multiplayer.js", "--copied-session", session], { timeoutMs: TIMEOUT_MS });
    if (r.exitCode === 0) {
      if (r.stdout.trim()) isColleagues(cleanName(r.stdout));
      return true;
    }
  } catch {
    // Without Node.js nothing of Isoplan's runs here, and no session of a colleague's was ever opened.
  }
  $.ui.log("isoplan: couldn't check whether this session is a copy of a colleague's", { to: "debug" });
  return false;
}

/** Whether the conversation holds a turn before the one that runs, or ended last; with `none`, no turn has started here yet, so any it holds is from before. True where it can't be read. */
export async function hasEarlierTurn($: Host, none = false): Promise<boolean> {
  try {
    const messages = await $.session.messages!({ last: LOOKED_AT }); // throws when the host has none
    if (!Array.isArray(messages) || messages.length >= LOOKED_AT) return true;
    const reply = messages.findIndex((m) => m.role === "assistant");
    return reply >= 0 && (none || messages.slice(reply).some((m) => m.role === "user"));
  } catch {
    return true;
  }
}
