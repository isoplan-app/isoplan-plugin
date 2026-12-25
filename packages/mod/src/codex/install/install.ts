// Putting Isoplan in place from inside Codex: this computer's part (the app that reports its sessions, the
// isoplan:// links), and Codex's own, its hooks and footer, once an office is connected. Called once for
// each session's server, soon after Codex has started it. Not built yet: nothing is put in place.

import type { CodexClient } from "../mcp/codex-client.js";
import type { Shown } from "../thread/shown.js";

export interface InstallOptions {
  claudeDir: string;
  /** Codex's own folder, CODEX_HOME. */
  codexHome: string;
  /** The plugin's folder and version, as this process was started with. */
  plugin: { root: string; version: string };
  codex: CodexClient;
  /** Says what it found, whenever that changes: every session's footer is drawn from it. */
  found(part: Partial<Installed>): void;
  log(text: string): void;
}

/** What it tells of this computer (thread/shown.ts). `hooks` turns `approved` by itself, with the first hook that comes. */
export type Installed = Pick<Shown, "codexTooOld" | "hooks">;

/** Puts in place what is missing or older. It settles once the app may be started; it never fails. */
export async function installFromCodex(_options: InstallOptions): Promise<void> {}
