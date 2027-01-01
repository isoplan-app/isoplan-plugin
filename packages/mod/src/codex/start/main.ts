// dist/codex-start.js: Isoplan's second server in codex/mcp.json, without a tool. Codex remembers which tools
// a server has, and on its background server, which everyone's Codex uses, it starts one it remembers only
// when something calls it. What calls Isoplan's are its hooks and its footer, and those go as the plugin is
// turned off or removed: turned on or added again, it was there and never ran. A server without a tool leaves
// nothing to remember, so Codex starts this one with every session.
//
// It puts back what is missing, and otherwise does nothing. It stays until the session ends, since Codex
// lists a server that has stopped as failed in /mcp.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { loadConfig } from "../../data-layer/config.js";
import { nodeIo } from "../../data-layer/io.js";
import { sessionLog } from "../../data-layer/report-session.js";
import { codexHomeOf } from "../codex-home.js";
import { installFromCodex } from "../install/install.js";
import { hasOwnParts } from "../install/own-parts.js";
import type { CodexClient } from "../mcp/codex-client.js";
import { createMcpServer } from "../mcp/server.js";
import { neverStop, openStdio } from "../mcp/stdio.js";
import { readPluginFiles } from "../plugin-files.js";

const { dir: claudeDir } = claudePaths(process.env, os.homedir());
const codexHome = codexHomeOf(process.env, os.homedir());
const { say } = sessionLog(claudeDir, "codex");
const log = (text: string) => say(`[${process.pid}, at the start] ${text}`);
neverStop(log);
// For the same reason as the other server (../main.ts).
process.chdir(os.homedir());

/** Where Codex does start the other server, that has put everything in place by then. */
const LET_THE_OTHER_MS = 3000;

async function putBack(codex: CodexClient): Promise<void> {
  await new Promise((r) => setTimeout(r, LET_THE_OTHER_MS));
  if (await hasOwnParts(codexHome)) return;
  const plugin = readPluginFiles(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const io = plugin.over(nodeIo());
  const config = () => loadConfig(io, path.join(plugin.root, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  await installFromCodex({ claudeDir, codexHome, plugin, config, log }, { codex, found: () => {} });
}

const send = openStdio({ onMessage: (message) => server.take(message), onEnd: () => process.exit(0), log });
const server = createMcpServer({
  version: "0.0.0",
  tools: [],
  resources: [],
  answerMaxBytes: 0,
  send,
  onSession: (codex) => void putBack(codex).catch((err: unknown) => log(`Isoplan couldn't be put back: ${String((err as Error)?.stack ?? err)}`)),
  log,
});
