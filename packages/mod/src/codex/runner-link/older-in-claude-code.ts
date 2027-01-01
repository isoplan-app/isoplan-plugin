// Whether Claude Code on this computer has an Isoplan plugin from before Codex sessions, and on. Each
// Claude Code session that starts then puts that plugin's app in place of this one's, so opening Codex
// again helps only until the next: what ends it is updating the plugin in Claude Code.

import fs from "node:fs/promises";
import path from "node:path";
import { managedDir, pluginDirsOf, pluginsDir, pluginState } from "../../install/state.js";
import { readWakeRecord } from "../../wake/wake.js";

export async function isOlderInClaudeCode(claudeDir: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const { dataLayer } = await readWakeRecord(claudeDir);
  if (!dataLayer) return false;
  const root = path.dirname(path.dirname(dataLayer));
  const [hasClaudeCodes, hasCodexs] = await Promise.all([".claude-plugin", ".codex-plugin"].map((kind) => fs.stat(path.join(root, kind, "plugin.json")).then(() => true, () => false)));
  // One that isn't there says nothing of its version.
  if (!hasClaudeCodes || hasCodexs) return false;
  return (await pluginState({ claudeDir, plugins: pluginsDir(claudeDir, env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(env) }, dataLayer)) === "enabled";
}
