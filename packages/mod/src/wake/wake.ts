// The wake hook's record (src/install): where the current data layer and runner are, or that it
// was uninstalled. Kept free of zod and the protocol so the hook starts fast.
//
// `dataLayer` is Claude Code's copy of the plugin, and `disabled` says the wake hook was uninstalled
// there by the install script: both are about Claude Code alone. `runner` is the machine's, whichever
// agent's install put it there. So on a computer where only Codex has Isoplan it is `{ runner }`, and
// where Claude Code was opted out while Codex goes on, `{ disabled: true, runner }`. The other
// agents' own records are in agents-set-up.json (src/install/agents-set-up.ts).

import path from "node:path";
import { readRecordFile, type RecordFile } from "./record-file.js";

/** The record install writes beside wake.mjs: where the current data layer and runner are, or that it was uninstalled. */
export type WakeRecord = { dataLayer: string; runner?: string } | { runner: string } | { disabled: true; runner?: string };

export const wakeScriptPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "wake.mjs");

export const wakeRecordPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "wake.json");

/** What wake.json says, each part null or false when it doesn't, or can't be read. */
export const readWakeRecord = async (claudeDir: string) => wakeRecordIn(await readRecordFile(wakeRecordPath(claudeDir)));

/** The same of a wake.json that has been read, for a caller that has to tell one that says nothing from one that can't be read. */
export function wakeRecordIn(file: RecordFile): { dataLayer: string | null; runner: string | null; disabled: boolean } {
  const { dataLayer, runner, disabled } = file.kind === "read" ? file.record : {};
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return { dataLayer: text(dataLayer), runner: text(runner), disabled: disabled === true };
}
