// Another plugin than Isoplan's in Codex, from a marketplace of its own on GitHub, to see that nothing of it
// changes when Isoplan's does.

import fs from "node:fs";
import path from "node:path";
import type { Computer } from "./made-up-computer.js";
import { runCodex } from "./run-codex.js";
import { commitPlugin, onGitHub } from "./stage-plugin.js";

/** Adds it, at version 1.0.0; the function it gives back puts another version on GitHub. */
export function addAnotherPlugin(computer: Computer): (version: string) => void {
  const market = path.join(computer.root, "tools");
  const plugin = path.join(market, "tidy", ".codex-plugin");
  const publish = (version: string) => {
    fs.writeFileSync(path.join(plugin, "plugin.json"), JSON.stringify({ name: "tidy", version, description: "Tidies up." }));
    commitPlugin(computer, market);
  };
  fs.mkdirSync(plugin, { recursive: true });
  fs.mkdirSync(path.join(market, ".claude-plugin"));
  fs.writeFileSync(path.join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "tools", owner: { name: "Team" }, plugins: [{ name: "tidy", source: "./tidy", description: "Tidies up." }] }));
  computer.git("-C", market, "init", "-q", "-b", "main");
  publish("1.0.0");
  runCodex(computer, "plugin", "marketplace", "add", onGitHub(computer, market, "team/tools"));
  runCodex(computer, "plugin", "add", "tidy@tools");
  return publish;
}
