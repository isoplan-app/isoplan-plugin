// Keeps the plugin up to date in Codex, for as long as the Isoplan app runs: a check (codex-check.ts) soon
// after the app starts, unless one was made in the last START_GAP_MS, and then every `updateCheckHours`, as
// often as in Claude Code. There a session makes them, which has its own environment and its project's folder to update
// in, and on a computer with no office another part of it (check-without-office.ts). Codex has one plugin
// for all its sessions, and the app runs with no office too, for as long as a session is used
// (without-office.ts), so here one place is enough.
//
// The first waits as long as after a Codex that has just started (`codexOwnUpdateCheckSeconds`). The app starts
// with the computer, and so, a moment later, may the person's first Codex, which looks itself: with both at it,
// and a newer version there, Codex says in the person's window that it couldn't update the marketplace.
//
// Open sessions keep the version they opened with, and say under the prompt to close Codex and open it again
// once there is a newer one (codex/install/newer-plugin.ts). The next Codex has it.

import type { Config } from "../data-layer/config.js";
import { checkCodexPlugin, CODEX_IS_STARTING } from "./codex-check.js";
import { START_GAP_MS } from "./update.js";

// How often it looks whether a check is due, by the clock: a timer of hours stands still while the computer sleeps.
const LOOK_MS = 60_000;

export interface CodexUpdates {
  claudeDir: string;
  config: () => Promise<Pick<Config, "updateCheckHours" | "codexOwnUpdateCheckSeconds">>;
  log: (text: string) => void;
  /** For tests. */
  check?: typeof checkCodexPlugin;
}

export function keepCodexPluginUpdated({ claudeDir, config, log, check = checkCodexPlugin }: CodexUpdates): void {
  const startedAt = performance.now();
  let isFirst = true;
  // One that breaks is tried again each time, and said once.
  let broken = "";
  const look = async () => {
    const { updateCheckHours, codexOwnUpdateCheckSeconds } = await config();
    if (!updateCheckHours) return;
    const ownCheckMs = codexOwnUpdateCheckSeconds * 1000;
    if (isFirst && performance.now() - startedAt < ownCheckMs) return;
    const everyMs = updateCheckHours * 3600_000;
    const checked = await check({ claudeDir, gapMs: isFirst ? Math.min(START_GAP_MS, everyMs) : everyMs, ownCheckMs });
    broken = "";
    if (checked === CODEX_IS_STARTING) return;
    isFirst = false;
    for (const text of checked.said) log(`update check: ${text}`);
  };
  const next = async (): Promise<void> => {
    await look().catch((err: unknown) => {
      const why = String((err as Error)?.message ?? err);
      if (why !== broken) log(`couldn't check for a newer version of the plugin in Codex: ${why}`);
      broken = why;
    });
    setTimeout(() => void next(), LOOK_MS).unref();
  };
  void next();
}
