// A person's prompt on its way to the model, and the steps that may take it for Isoplan first. A step
// is a function: it answers null to a prompt that isn't its own, and the next one is asked.
//
// It runs inside Codex's hook, so the person sees nothing of their prompt until it answers, and Codex
// waits for a day at most (a menu stays open while they are away). Anything else a step waits for it
// limits itself, and it stops when `signal` is aborted: the person pressed Esc.

import type { Forms } from "../mcp/forms.js";
import type { Thread } from "../thread/thread.js";
import type { TypedBy } from "./typed-by.js";

export interface PersonsPrompt {
  /** What was typed. */
  text: string;
  /** The session it was typed in: always a session's lead's own thread. */
  thread: Thread;
  /** The session's folder now. */
  folder: string;
  signal: AbortSignal;
  /** Menus worked with arrows, where Codex shows them. */
  forms: Forms;
  /** It was typed while the agent works, so it joins the turn that runs: Codex adds no skill's text to it then. */
  isAddedToTurn?: boolean;
  /** Who sent it (typed-by.ts): the agent can send its own session a prompt, as a program in its shell. */
  typedBy(): Promise<TypedBy>;
  /**
   * Tells Isoplan's app of the prompt now, for a step that has more to do before it answers: the session is
   * at work from here on. Told once its hook has gone back, it is told as one that is over.
   */
  tellApp?(): Promise<void>;
}

/**
 * What became of a prompt that was for Isoplan. `person`: it is used up: the model never sees it, and the
 * person is shown `say`. With `agentGoesOn` it only told them something: typed while their agent works, it
 * goes on to the model, which Codex would stop for good otherwise, and is told that it was answered. `model`: it goes on to the model, which is given `context` with it; the person is
 * shown `say`. `on`: it goes on as any other prompt, and the person is shown `say`.
 */
export type Used = { to: "person"; say: string; agentGoesOn?: true } | { to: "model"; context: string; say?: string } | { to: "on"; say: string };

export type PromptStep = (prompt: PersonsPrompt) => Promise<Used | null> | Used | null;
