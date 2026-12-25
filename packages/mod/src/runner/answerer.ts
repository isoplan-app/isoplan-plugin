// The answerer: the one boundary between the runner and the agent that answers from a session's
// context. The runner's queue, caps, secret scan and link know only this; everything about one
// agent (Claude Code's command line, its output, how it meters tokens, where its binary is) sits
// behind it, in claude.ts for Claude Code and in codex-answerer.ts for Codex.

/** A session's lead, as the runner checks it before asking. */
export interface Lead {
  /** The folder the session runs in, which the fork must run in too. */
  cwd: string;
  /** Its turn is open now. */
  working: boolean;
  /** It was compacted, so earlier work survives only as a summary. */
  compacted: boolean;
  /** Its context in tokens, which a fork reads in full; 0 when unknown. */
  context: number;
  /** When it was last at work, in ms since the epoch. */
  lastActive: number;
}

/** Tokens one fork used, with cache reads and writes apart since they are priced apart. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface Ask {
  /** Sent first, the same text every time, so the lead's context is reused from cache. Codex takes one message, so its answerer has instructions of its own. */
  instructions: string;
  /** The question, or the request for a brief. */
  request: string;
  timeoutMs: number;
}

/**
 * Why there is no answer, as the server is told it: a kind, never the fork's own output, which
 * hasn't been through the secret scan.
 */
export type FailureKind = "timed-out" | "failed" | "not-set-up" | "no-claude" | "no-codex";

/**
 * The answer's text, or why there is none: `kind` for the server, `detail` for the local log
 * only. Usage is what was spent either way; null when it isn't known.
 */
export type Answered = { ok: true; text: string; usage: Usage | null } | { ok: false; kind: FailureKind; detail: string; usage: Usage | null };

export interface Answerer {
  /** The session's lead, or null when this answerer has no such session on this machine. */
  lead(session: string): Promise<Lead | null>;
  /** Answers `ask` from a fork of the session's lead, never changing the session itself. */
  ask(session: string, lead: Lead, ask: Ask): Promise<Answered>;
  /** Ends every fork still running, at once, as the runner exits. */
  close(): void;
}
