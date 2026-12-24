// The session's title, from the name its coding agent gives it. Codex first names a session with the
// person's own first prompt, and only later with a title it writes; prompts never leave the machine
// (ADR 0004). So a name that is a prompt, or the start of one cut off, is never the title, and the
// session goes by its branch until there is a better one.

import type { NameState, SessionState } from "./session-state.js";

/** How much of a prompt is kept to compare names with, and how many prompts. */
const START = 200;
const MAX_PROMPTS = 50;
/** The longest title sent. */
const MAX_TITLE = 200;

// As a name may have been made from a prompt: on one line, cut off with or without dots, in any case.
const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const uncut = (name: string) => plain(name).replace(/\s*(?:…|\.\.\.)$/, "");

/** Keeps the start of `prompt`: the first ones for the session's life, as Codex names it by the first. */
export function rememberPrompt(name: NameState, prompt: string): void {
  const text = plain(prompt);
  if (!text) return;
  const start = text.slice(0, START);
  if (name.prompts.some((p) => p.start === start)) return;
  name.prompts.push({ start, cut: text.length > START });
  if (name.prompts.length > MAX_PROMPTS) name.prompts.splice(MAX_PROMPTS / 2, 1);
}

/** The coding agent shows the session under `name` now. */
export function nameSeen(state: SessionState, name: string | null): void {
  const text = name?.replace(/\s+/g, " ").trim() || null;
  state.name.current = text;
  // Until every prompt so far is known, a name can't be told from one: it may be the first prompt of a
  // session resumed or forked from one the runner never saw, or of one still on its way here.
  if (text && state.name.unsure === null && !(state.fromStart && state.name.prompts.length)) state.name.unsure = text;
}

const isPrompt = (name: NameState, text: string): boolean => {
  const said = uncut(text);
  return !said || name.prompts.some((p) => p.start.startsWith(said) || (p.cut && said.startsWith(p.start)));
};

/** The session's title; null while its name says nothing but what the person typed. */
export function titleOf({ name }: SessionState): string | null {
  if (!name.current || name.current === name.unsure || isPrompt(name, name.current)) return null;
  return name.current.length > MAX_TITLE ? `${name.current.slice(0, MAX_TITLE - 1).trimEnd()}…` : name.current;
}
