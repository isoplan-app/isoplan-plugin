// Which menu a session gets when Isoplan has something to ask its person:
//
// - `arrows`: choices worked with the arrow keys, in a pop-up of Codex's (mcp/forms.ts), wherever Codex
//   shows one to the person. That includes its own reviewer (`auto-review`), which leaves them to the person.
// - `footer-list`: with approvals off Codex says no to every pop-up unseen, so the choices are a numbered
//   list in Isoplan's footer.
// - `blocked-list`: the same, where the person has a footer of their own: the list is in what Codex shows
//   of the prompt it was asked for in ("Blocked by hook"), which the model never gets.

import type { Thread } from "../thread/thread.js";

export type Menu = "arrows" | "footer-list" | "blocked-list";

// The sessions in which a pop-up came back unseen, by what their approvals were then: `granular` says no
// to every one or to none, and only trying tells. The person may change it.
const unseen = new WeakMap<Thread, string | null>();

const approvals = (thread: Thread) => thread.snapshot?.approvals ?? null;

/** A pop-up of this session's came back `unseen` (mcp/forms.ts): it gets lists from now on, until its approvals change. */
export const popUpWasUnseen = (thread: Thread): void => void unseen.set(thread, approvals(thread));

/** `footerFreshSeconds` is config.json's: Codex reads a footer it shows about once a second. */
export function whichMenu(thread: Thread, footerFreshSeconds: number, now = Date.now()): Menu {
  const hasPopUps = approvals(thread) !== "never" && !(unseen.has(thread) && unseen.get(thread) === approvals(thread));
  if (hasPopUps) return "arrows";
  return thread.readAt !== null && now - thread.readAt <= footerFreshSeconds * 1000 ? "footer-list" : "blocked-list";
}
