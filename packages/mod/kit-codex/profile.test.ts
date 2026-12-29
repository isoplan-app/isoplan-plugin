// A person's profile (isoplan-app#531) on a computer with only Codex and no office: Isoplan's app, which
// the plugin in Codex started, counts their sessions, with nothing of Isoplan's in Codex's own files; and it
// notices by itself that the plugin has gone, since no hook of Isoplan's is there to.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { configPath, hooksPath } from "../src/codex/install/own-parts.js";
import { keepAccount } from "../src/profile/account-file.js";
import { profileDir, profileFiles } from "../src/profile/folder.js";
import { runnerLockPath } from "../src/runner/start.js";
import { readTotals } from "../src/usage/files.js";
import { codexKit } from "./kit.js";
import { runCodex } from "./run-codex.js";

test("with only Codex and no office its sessions are counted, and once the plugin is removed the app goes with the profile's key, and the counts stay", { timeout: 420_000 }, async () => {
  const kit = await codexKit({ hooks: "none", footer: "none", installs: true, office: false });
  const { claudeDir, codexHome } = kit.computer;
  const files = profileFiles(profileDir(claudeDir));
  // Counted every few seconds, and never sent past this computer.
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ countUsageHours: 0.001, accounts: "http://127.0.0.1:9" }));
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Done\./);
  const counted = async () => Object.values((await readTotals(profileDir(claudeDir), () => {}))?.days ?? {}).reduce((n, day) => n + (day.agents.codex?.started ?? 0), 0);
  await expect.poll(counted, { timeout: 90_000, interval: 500 }).toBe(1);
  expect(fs.existsSync(hooksPath(codexHome))).toBe(false);
  expect(fs.readFileSync(configPath(codexHome), "utf8")).not.toContain("status_line_provider");
  expect(codex.text(true)).not.toMatch(/profile/i);
  expect(await codex.quit()).toBe(true);

  await keepAccount(profileDir(claudeDir), { key: "k".repeat(43), email: "sam@example.com", origin: "http://127.0.0.1:9" });
  runCodex(kit.computer, "plugin", "remove", "isoplan@isoplan");
  await expect.poll(() => [files.account, runnerLockPath(claudeDir)].some((file) => fs.existsSync(file)), { timeout: 200_000, interval: 1000 }).toBe(false);
  expect([files.totals, files.history].every((file) => fs.existsSync(file))).toBe(true);
  expect(await counted()).toBe(1);
});
