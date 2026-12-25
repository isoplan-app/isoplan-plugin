// The plugin's files after its folder has gone, as it does when Codex updates the plugin under a session.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { loadConfig } from "../data-layer/config.js";
import { defaults, modDir, tempRoot } from "../data-layer/fixture.js";
import { nodeIo } from "../data-layer/io.js";
import { readPluginFiles } from "./plugin-files.js";

test("a session goes on with the config, prompts and version it started with, and with the person's own settings as they are now", async () => {
  const root = path.join(tempRoot(), "1.2.3");
  const user = path.join(tempRoot(), "config.json");
  fs.mkdirSync(path.join(root, ".codex-plugin"), { recursive: true });
  fs.mkdirSync(path.join(root, "prompts"));
  fs.writeFileSync(path.join(root, ".codex-plugin", "plugin.json"), JSON.stringify({ version: "1.2.3" }));
  for (const file of ["config.json", "prompts/brief.md"]) fs.copyFileSync(path.join(modDir, file), path.join(root, file));
  const plugin = readPluginFiles(root);
  fs.renameSync(root, `${root}-gone`);

  expect(plugin.version).toBe("1.2.3");
  expect(plugin.text("prompts/brief.md")).toBe(fs.readFileSync(path.join(modDir, "prompts/brief.md"), "utf8"));
  const config = () => loadConfig(plugin.over(nodeIo()), path.join(root, "config.json"), user);
  expect((await config()).codexHookAnswerSeconds).toBe(defaults.codexHookAnswerSeconds);
  fs.writeFileSync(user, JSON.stringify({ codexHookAnswerSeconds: 3 }));
  expect((await config()).codexHookAnswerSeconds).toBe(3);
});
