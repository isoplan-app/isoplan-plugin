// The session's title, from the name its coding agent gives it. Codex first names a session with the
// person's own first prompt, and only later with a title it writes; prompts never leave the machine
// (ADR 0004). So a name that is a prompt, or the start of one cut off, is never the title, and the
// session goes by its branch until there is a better one.

import { isNameFrom, promptStarts } from "./prompt-names.js";
import type { NameState, SessionState } from "./session-state.js";

/** How many prompts are kept to compare names with. */
const MAX_PROMPTS = 50;
/** The longest title sent. */
const MAX_TITLE = 200;

/** Keeps the start of `prompt`: the first ones for the session's life, as Codex names it by the first. */
export function rememberPrompt(name: NameState, prompt: string): void {
  for (const start of promptStarts(prompt)) {
    const said = JSON.stringify(start);
    if (name.prompts.some((p) => JSON.stringify(p) === said)) continue;
    name.prompts.push(start);
    if (name.prompts.length > MAX_PROMPTS) name.prompts.splice(MAX_PROMPTS / 2, 1);
  }
}

/** Isoplan's app started again: a prompt may have been typed while it wasn't there, and the session be named by it. */
export function promptsMissed(state: SessionState): void {
  if (titleOf(state) === null) state.fromStart = false;
}

/** The coding agent shows the session under `name`, as read at `at`. */
export function nameSeen(state: SessionState, name: string | null, at: number): void {
  const text = name?.replace(/\s+/g, " ").trim() || null;
  if (text !== state.name.current) Object.assign(state.name, { current: text, at });
  // Until every prompt so far is known, a name can't be told from one: it may be the first prompt of a
  // session resumed or forked from one the runner never saw, or of one still on its way here.
  if (text && state.name.unsure === null && !(state.fromStart && state.name.prompts.length)) state.name.unsure = text;
}

// One without a letter or digit names nothing.
const isPrompt = (name: NameState, text: string): boolean => !/[\p{L}\p{N}]/u.test(text) || name.prompts.some((p) => isNameFrom(text, p));

/** The session's title; null while its name says nothing but what the person typed. */
export function titleOf({ name }: SessionState): string | null {
  if (!name.current || name.current === name.unsure || isPrompt(name, name.current)) return null;
  return name.current.length > MAX_TITLE ? `${name.current.slice(0, MAX_TITLE - 1).trimEnd()}…` : name.current;
}
