import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { isOlderInClaudeCode } from "./older-in-claude-code.js";

test("Claude Code's plugin is the one to update only where it is there, on, and from before Codex", async () => {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), "isoplan-older-"));
  const put = (file: string, text: string) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
  const isOlder = () => isOlderInClaudeCode(claudeDir, {});
  // Isoplan is here for Codex alone.
  expect(await isOlder()).toBe(false);
  const root = path.join(claudeDir, "plugins", "cache", "isoplan", "isoplan", "0.28.2");
  put(path.join(claudeDir, "isoplan", "wake.json"), JSON.stringify({ dataLayer: path.join(root, "dist", "data-layer.js") }));
  expect(await isOlder()).toBe(false);
  put(path.join(root, ".claude-plugin", "plugin.json"), "{}");
  expect(await isOlder()).toBe(true);
  put(path.join(claudeDir, "settings.json"), JSON.stringify({ enabledPlugins: { "isoplan@isoplan": false } }));
  put(path.join(claudeDir, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "isoplan@isoplan": [{ scope: "user", installPath: root, version: "0.28.2" }] } }));
  expect(await isOlder()).toBe(false);
  put(path.join(claudeDir, "settings.json"), "{}");
  expect(await isOlder()).toBe(true);
  put(path.join(root, ".codex-plugin", "plugin.json"), "{}");
  expect(await isOlder()).toBe(false);
});
