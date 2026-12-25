// What Isoplan did in Codex's own files, <claude dir>/isoplan/codex-files.json, by the CODEX_HOME they are
// in: a person may have more than one. Only what those files can't say themselves. Without it Isoplan's
// entries are still found and taken out, but a footer the person took out would be put back.

import fs from "node:fs/promises";
import path from "node:path";
import type { AgentSetUp } from "../../install/agents-set-up.js";
import { isUnknown, readRecordFile } from "../../wake/record-file.js";
import { writeIfChanged } from "../../install/whole-file.js";

export interface CodexFiles {
  /** The folder that is there for as long as this Codex has the plugin (AgentSetUp.plugin). */
  plugin: string;
  /** AgentSetUp.otherDrive. */
  otherDrive?: true;
  /** The version of Codex that last ran here with it. */
  codex: string | null;
  /** The footer has been settled once: Isoplan's was put in, or the person had their own. It is never put in again after that. */
  isFooterSettled?: boolean;
  /** Isoplan made the `[tui]` its footer's setting is in, and hooks.json itself. */
  madeTuiTable?: boolean;
  madeHooksFile?: boolean;
}

export const codexFilesPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex-files.json");

/** Each CODEX_HOME with what is known of it; an entry that isn't whole is passed over. */
export async function readCodexFiles(claudeDir: string): Promise<Record<string, CodexFiles>> {
  const file = await readRecordFile(codexFilesPath(claudeDir));
  if (file.kind === "unreadable") throw file.err;
  const homes = isUnknown(file) || file.kind !== "read" ? {} : file.record;
  return Object.fromEntries(Object.entries(homes).filter((e): e is [string, CodexFiles] => typeof (e[1] as CodexFiles | null)?.plugin === "string"));
}

/** Each CODEX_HOME there as an agent's entry has it. */
export const codexHomesIn = async (claudeDir: string): Promise<AgentSetUp[]> => Object.entries(await readCodexFiles(claudeDir)).map(([home, { plugin, otherDrive }]) => ({ home, plugin, ...(otherDrive && { otherDrive }) }));

/** Writes what is known of `home`, or with null takes it out, and the file with the last one. Call it under the install's lock. */
export async function recordCodexFiles(claudeDir: string, home: string, files: CodexFiles | null): Promise<void> {
  const { [home]: _, ...others } = await readCodexFiles(claudeDir);
  const now = files ? { ...others, [home]: files } : others;
  if (Object.keys(now).length) await writeIfChanged(codexFilesPath(claudeDir), JSON.stringify(now, null, 2) + "\n");
  else await fs.rm(codexFilesPath(claudeDir), { force: true });
}
