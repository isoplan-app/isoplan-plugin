// What the office is told when a fork of a session gave no answer, by the kind of failure and the
// session's coding agent. People read it, after "<name>'s machine can't answer now:" or "No brief was
// written by the session:". What went wrong in detail stays in the local log.

import type { FailureKind } from "./answerer.js";
import { namedSession } from "./reported-session.js";

const CLAUDE_CODE: Record<Exclude<FailureKind, "no-codex">, string> = {
  "timed-out": "the fork took too long to answer",
  failed: "the fork couldn't answer",
  "not-set-up": "this machine can't run the fork; its owner can see why in the runner's log",
  "no-claude": "Claude Code for the terminal isn't installed on this machine, so it can't run the fork",
};

const CODEX: Record<Exclude<FailureKind, "no-claude">, string> = {
  "timed-out": "Codex took too long to answer",
  failed: "Codex couldn't answer; Isoplan's log on that computer says why",
  "not-set-up": "Codex couldn't start on that computer; its owner should check that they are logged in to Codex",
  "no-codex": "Isoplan doesn't know yet where Codex is on that computer; its owner should open Codex there once",
};

const isCodexs = (session: string) => namedSession(session)?.source === "codex";

export const failureText = (session: string, kind: FailureKind): string => ({ ...CLAUDE_CODE, ...CODEX, ...(isCodexs(session) ? {} : CLAUDE_CODE) })[kind];

/** When it is Isoplan itself that failed. */
export const brokenText = (session: string): string => (isCodexs(session) ? "something went wrong in Isoplan on that computer; its log there says why" : "the runner failed");
