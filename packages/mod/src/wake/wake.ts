// The wake hook's record (src/install): where the current data layer and runner are, or that it
// was uninstalled. Kept free of zod and the protocol so the hook starts fast.
//
// `dataLayer` is Claude Code's copy of the plugin, and `disabled` says the wake hook was uninstalled
// there by the install script: both are about Claude Code alone. `runner` is the machine's, whichever
// agent's install put it there. So on a computer where only Codex has Isoplan it is `{ runner }`, and
// where Claude Code was opted out while Codex goes on, `{ disabled: true, runner }`. The other
// agents' own records are in agents-set-up.json (src/install/agents-set-up.ts).

import fs from "node:fs/promises";
import path from "node:path";

/** The record install writes beside wake.mjs: where the current data layer and runner are, or that it was uninstalled. */
export type WakeRecord = { dataLayer: string; runner?: string } | { runner: string } | { disabled: true; runner?: string };

export const wakeRecordPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "wake.json");

/** What wake.json says, each part null or false when it doesn't, or can't be read. */
export async function readWakeRecord(claudeDir: string): Promise<{ dataLayer: string | null; runner: string | null; disabled: boolean }> {
  try {
    const record = JSON.parse(await fs.readFile(wakeRecordPath(claudeDir), "utf8")) as { dataLayer?: unknown; runner?: unknown; disabled?: unknown };
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    return { dataLayer: text(record.dataLayer), runner: text(record.runner), disabled: record.disabled === true };
  } catch {
    // None yet, or not readable: nothing is known.
    return { dataLayer: null, runner: null, disabled: false };
  }
}
