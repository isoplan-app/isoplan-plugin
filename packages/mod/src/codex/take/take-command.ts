// `$isoplan:take <code>`: takes a handover inside the prompt's hook, with its brief going to the model as
// the prompt's context. It may be typed in any session, as in Claude Code, and an office may be named
// after the code: `$isoplan:take ABCD-EFGH --office Acme`.

import { CODEX_WORDS } from "../../agent-words.js";
import { TAKE_CODE } from "../../handoff/accepted-input.js";
import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";
import { waitingHandovers } from "../thread/shown.js";
import { takeForPerson } from "./take-for-person.js";

const WHERE = `it is eight letters and digits, in the handover's email, on its page and on the floor`;
const MISSING = `Give the handover's take code: ${WHERE}. Type it like this: ${CODEX_WORDS.takeCommand("ABCD-EFGH")}`;
const NOT_ONE = `That isn't a take code: ${WHERE}. Type it like this: ${CODEX_WORDS.takeCommand("ABCD-EFGH")}`;

/** The code and the office typed after the command; null when it isn't exactly that. */
export function takeAsked(args: string): { code: string; office: string | null } | null {
  const [, code = "", quoted, plain] = /^(\S+)(?:\s+--office[\s=]+(?:"([^"]+)"|(\S.*)))?$/.exec(args.trim()) ?? [];
  return TAKE_CODE.test(code) ? { code, office: (quoted ?? plain)?.trim() || null } : null;
}

const same = (a: string, b: string) => a.replace("-", "").toUpperCase() === b.replace("-", "").toUpperCase();

export const takeCommand =
  (parts: CodexParts): CommandDone =>
  async (prompt, args) => {
    if (!args) return { to: "person", say: MISSING, agentGoesOn: true };
    const asked = takeAsked(args);
    if (!asked) return { to: "person", say: NOT_ONE, agentGoesOn: true };
    // Whose it is, and what it is called, is known only of one that waits for this person; the office's answer doesn't say.
    const known = waitingHandovers(prompt.thread.shown).find((w) => same(w.code, asked.code));
    return takeForPerson(parts, prompt, { code: asked.code, office: asked.office ?? known?.server ?? null, from: known?.from ?? "", title: known?.title, isCommand: true });
  };
