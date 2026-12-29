// A marketplace on the made-up computer with the plugin as it is built, whole, so what Codex makes of
// Claude Code's half of it is tested too. Two things differ from the real one: Isoplan's servers are told
// which computer they are on in so many words, and there is no release of the desktop app to fetch.

import fs from "node:fs";
import path from "node:path";
import type { Computer } from "./made-up-computer.js";

const mod = path.dirname(import.meta.dirname);
const PARTS = [".claude-plugin", ".codex-plugin", "codex", "commands", "hooks", "dist", "prompts", "config.json", "runner.json", "secret-patterns.json", "personal-data-patterns.json", "usage-model-names.json"];

/** The folder to add to Codex as a marketplace, and the plugin's in it. */
export function stagePlugin({ root, env }: Computer): { marketplace: string; plugin: string } {
  const marketplace = path.join(root, "market");
  const plugin = path.join(marketplace, "packages", "mod");
  fs.cpSync(path.join(mod, "..", "..", ".claude-plugin"), path.join(marketplace, ".claude-plugin"), { recursive: true });
  for (const part of PARTS) fs.cpSync(path.join(mod, part), path.join(plugin, part), { recursive: true });
  const file = path.join(plugin, "codex", "mcp.json");
  const servers = JSON.parse(fs.readFileSync(file, "utf8")) as { mcpServers: Record<string, Record<string, unknown>> };
  const { HOME, USERPROFILE, CODEX_HOME, CLAUDE_CONFIG_DIR, ISOPLAN_NO_OS_REGISTRATION, GIT_CONFIG_GLOBAL } = env;
  for (const server of Object.values(servers.mcpServers)) server.env = { HOME, USERPROFILE, CODEX_HOME, CLAUDE_CONFIG_DIR, ISOPLAN_NO_OS_REGISTRATION, GIT_CONFIG_GLOBAL };
  fs.writeFileSync(file, JSON.stringify(servers, null, 2));
  return { marketplace, plugin };
}
