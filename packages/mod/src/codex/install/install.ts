// Putting Isoplan in place from inside Codex: this computer's part (the app that reports its sessions, the
// isoplan:// links), and Codex's own, its hooks and footer, once an office is connected. Called once in
// each session's server and each subagent's, soon after Codex has started it, so several may be at it at
// the same time. Not built yet: nothing is put in place.

import type { CodexClient } from "../mcp/codex-client.js";
import type { CodexParts } from "../parts.js";
import type { Shown } from "../thread/shown.js";

/** What it tells of this computer (thread/shown.ts). `hooks` turns `approved` by itself, with the first hook that comes. */
export type Installed = Pick<Shown, "codexTooOld" | "hooks">;

export interface Install {
  codex: CodexClient;
  /** Says what it found, whenever that changes: every session's footer is drawn from it. */
  found(part: Partial<Installed>): void;
}

/** Puts in place what is missing or older. It settles once Isoplan's app may be started, which waits for it. */
export async function installFromCodex(_parts: CodexParts, _install: Install): Promise<void> {}
