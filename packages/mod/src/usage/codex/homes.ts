// Every CODEX_HOME that the Isoplan of one config folder knows. A person may have more than one, as for work
// and for themselves: the one its environment names, and each whose Codex has opened a session with the plugin
// (codex-files.json), whichever Codex or Claude Code started the Isoplan app. One that was counted once is
// counted on, also when neither names it any more, so its days don't stop there.

import { codexHomeOf } from "../../codex/codex-home.js";
import { readCodexFiles } from "../../codex/install/files-record.js";

/** `named` and those recorded in `claudeDir`, each once, in one spelling. */
export async function codexHomesOf(claudeDir: string, named: readonly string[]): Promise<string[]> {
  const recorded = Object.keys(await readCodexFiles(claudeDir).catch(() => ({})));
  return [...new Set([...named, ...recorded].map((dir) => codexHomeOf({ CODEX_HOME: dir }, "")))];
}
