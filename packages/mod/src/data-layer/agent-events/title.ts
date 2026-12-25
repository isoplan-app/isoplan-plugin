// The session's title, from the name its coding agent gives it. Codex names a session with the
// person's own first prompt at once, and puts a title it writes in its place a moment later; prompts
// never leave the machine (ADR 0004). So a name is the title only once it is known not to be a prompt,
// and the session goes by its branch until there is one.
//
// It isn't enough that a name is like no prompt Isoplan knows of, as the one it was made from may not
// have reached Isoplan (its app was starting again, say). A name can be told from it in two ways:
// - it took the place of another: in a session of its own, the prompt is only ever the first name; or
// - the session's first prompt is known, and the name isn't it.
// A session resumed or forked comes with a name, which may be a prompt from before. The next one is
// written for the fork's own first prompt, or is that prompt when Codex couldn't write one, so there
// both must hold.

import { isNameFrom, promptStarts } from "./prompt-names.js";
import type { NameState, SessionState } from "./session-state.js";

/** How many prompts are kept to compare names with. */
const MAX_PROMPTS = 50;
/** The longest title sent. */
const MAX_TITLE = 200;
/**
 * Codex tells of a session's start as its first prompt is sent, and of that prompt right after it: 0.2
 * seconds, with no other hooks. One that comes later may be the next, with the first one lost.
 */
const FIRST_PROMPT_MS = 1500;

/** Codex told of the session's start: at its first prompt since it was made, or opened again. */
export function startSeen(name: NameState, at: number): void {
  name.startedAt = at;
}

/** Keeps the start of `prompt`: the first ones for the session's life, as Codex names it by the first. `at`: when the session's lead was sent it; null for a subagent's. */
export function rememberPrompt(name: NameState, prompt: string, at: number | null): void {
  if (at !== null) name.firstPromptAt = Math.min(at, name.firstPromptAt ?? at);
  for (const start of promptStarts(prompt)) {
    const said = JSON.stringify(start);
    if (name.prompts.some((p) => JSON.stringify(p) === said)) continue;
    name.prompts.push(start);
    if (name.prompts.length > MAX_PROMPTS) name.prompts.splice(MAX_PROMPTS / 2, 1);
  }
}

/** The coding agent shows the session under `name`, as read at `at`. */
export function nameSeen({ name }: SessionState, shown: string | null, at: number): void {
  const text = shown?.replace(/\s+/g, " ").trim();
  // A session that has a name keeps one.
  if (!text || text === name.current) return;
  Object.assign(name, { isReplacement: name.current !== null, current: text, at });
}

const knowsFirstPrompt = ({ startedAt, firstPromptAt }: NameState): boolean => startedAt !== null && firstPromptAt !== null && firstPromptAt >= startedAt && firstPromptAt - startedAt < FIRST_PROMPT_MS;

/** Whether the name could be a prompt that never reached Isoplan. */
const mayBeUnknownPrompt = ({ fromStart, name }: SessionState): boolean => (fromStart ? !name.isReplacement && !knowsFirstPrompt(name) : !(name.isReplacement && knowsFirstPrompt(name)));

// One without a letter or digit names nothing, and one that is cut off is always a prompt.
const isPrompt = (name: NameState, text: string): boolean => !/[\p{L}\p{N}]/u.test(text) || /(…|\.\.\.)$/.test(text) || name.prompts.some((p) => isNameFrom(text, p));

/** The session's title; null while its name may be what the person typed. */
export function titleOf(state: SessionState): string | null {
  const { current } = state.name;
  if (!current || isPrompt(state.name, current) || mayBeUnknownPrompt(state)) return null;
  return current.length > MAX_TITLE ? `${current.slice(0, MAX_TITLE - 1).trimEnd()}…` : current;
}
