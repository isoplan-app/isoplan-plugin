import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { pluginIdOf } from "../install/state.js";
import { checkForUpdatesWithoutOffice } from "./check-without-office.js";
import { OFF_VARIABLES } from "./update.js";

afterEach(() => vi.unstubAllEnvs());

// A plugin in Claude Code's cache, and a stand-in `claude` that writes down what it was asked.
function installed() {
  for (const name of OFF_VARIABLES) vi.stubEnv(name, "");
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const plugins = path.join(claudeDir, "plugins");
  const dist = path.join(plugins, "cache", "isoplan", "isoplan", "1.0.0", "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, "isoplan"));
  const self = path.join(dist, "data-layer.js");
  fs.writeFileSync(self, "");
  fs.writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify({ enabledPlugins: { "isoplan@isoplan": true } }));
  fs.writeFileSync(path.join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "isoplan@isoplan": [{ scope: "user", installPath: path.dirname(dist), version: "1.0.0" }] } }));
  const asked = path.join(root, "asked.txt");
  const claude = path.join(root, "claude.js");
  fs.writeFileSync(claude, `require("node:fs").appendFileSync(${JSON.stringify(asked)}, process.argv.slice(2).join(" ") + "\\n")`);
  fs.writeFileSync(path.join(claudeDir, "isoplan", "claude-binary.json"), JSON.stringify({ path: claude }));
  const said: string[] = [];
  const run = (hours: number) => checkForUpdatesWithoutOffice({ place: { claudeDir, plugins, managed: path.join(root, "managed"), pluginDirs: [] }, self, cwd: root, hours: async () => hours, log: (t) => void said.push(t) });
  return { plugins, self, said, run, asked: () => (fs.existsSync(asked) ? fs.readFileSync(asked, "utf8").trim().split("\n") : []) };
}

test("a computer with no office still updates its plugin", async () => {
  const p = installed();
  expect(pluginIdOf(p.plugins, p.self)).toBe("isoplan@isoplan");
  const stop = p.run(6);
  await expect.poll(p.asked, { timeout: 20000 }).toEqual(["plugin marketplace update isoplan", expect.stringContaining("plugin update isoplan@isoplan")]);
  stop();
});

test("it checks nothing where the person turned updates off", async () => {
  const none = installed();
  none.run(0)();
  const off = installed();
  vi.stubEnv("DISABLE_AUTOUPDATER", "1");
  const stop = off.run(6);
  await expect.poll(() => off.said).toEqual([expect.stringContaining("DISABLE_AUTOUPDATER is set")]);
  stop();
  expect([none.asked(), off.asked()]).toEqual([[], []]);
});
