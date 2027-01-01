// A computer for the tests of what becomes of Isoplan as its plugin goes from one place or another: Claude
// Code and any number of CODEX_HOMEs, each with the plugin, or with it off, removed or out of reach.

import fs from "node:fs";
import path from "node:path";
import { codexOwnParts, putOwnPartsIn, recordCodex, takeOutWhereGone, takeOutWhereOff } from "../codex/install/own-parts.js";
import { stopIfAllOff, uninstallIfGone } from "../runner/uninstalled-plugins.js";
import { agentStates, recordAgent } from "./agents-set-up.js";
import { computer } from "./two-agents-fixture.js";
import { uninstallInBackground, type UninstallOptions } from "./uninstall.js";

// Isoplan waits with a file that was written just now, as another program may still be at it.
const written = new Date(Date.now() - 60_000);
const asOfOld = (home: string) => {
  for (const file of ["config.toml", "hooks.json"].map((name) => path.join(home, name))) if (fs.existsSync(file)) fs.utimesSync(file, written, written);
};

export const CLAUDE = ["never", "on", "off", "removed"] as const;
export const HOME = ["on", "off", "removed", "gone", "away"] as const;
type ClaudeIs = (typeof CLAUDE)[number];
type HomeIs = (typeof HOME)[number];

/** Isoplan set up in Claude Code, unless it never was, and in each CODEX_HOME, the last one opened last. Then each becomes what it is to be: "gone" is renamed or deleted with its project, "away" on a drive that isn't there. */
export async function computerWith(claude: ClaudeIs, homes: readonly HomeIs[]) {
  const c = computer();
  const { claudeDir } = c;
  for (const [file, text] of [["pairing.json", "{}"], ["config.json", "{}"], ["wake.mjs", ""], ["runner/app.json", "{}"]] as const) c.write(path.join(c.isoplan, file), text);
  const dataLayer = path.join(c.claude.root("0.31.0"), "dist", "data-layer.js");
  c.write(path.join(c.isoplan, "wake.json"), JSON.stringify({ runner: "runner.mjs", ...(claude !== "never" && { dataLayer }) }));
  if (claude !== "never") c.claude.install("0.31.0");
  if (claude === "off") c.write(c.paths.settings, JSON.stringify({ enabledPlugins: { "isoplan@isoplan": false } }));

  const all = homes.map((is, i) => {
    const home = path.join(c.root, `project-${i}`, ".codex");
    return { is, home, plugin: path.join(home, "plugins", "cache", "isoplan", "isoplan"), config: path.join(home, "config.toml"), hooks: path.join(home, "hooks.json") };
  });
  for (const { home, plugin } of all) {
    c.write(path.join(plugin, "0.31.0", "plugin.json"), "{}");
    c.write(path.join(home, "config.toml"), 'model = "gpt"\n');
    asOfOld(home);
    await recordCodex(claudeDir, { home, plugin }, "0.180.0");
    await putOwnPartsIn(claudeDir, { home, plugin }, { lookAgainMs: 0 });
    await recordAgent(claudeDir, "codex", { home, plugin });
  }

  if (claude === "removed") c.claude.uninstall();
  // As it is recorded while its drive is there.
  for (const { is, home } of all) if (is === "away") {
    // Under the agent in the one, and under the folder in the other.
    for (const [name, key] of [["agents-set-up.json", "codex"], ["codex-files.json", home]] as const) {
      const file = path.join(c.isoplan, name);
      const record = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { home?: string }>;
      if (record[key] && (record[key].home ?? home) === home) fs.writeFileSync(file, JSON.stringify({ ...record, [key]: { ...record[key], otherDrive: true } }));
    }
  }
  for (const { is, home, plugin, config } of all) {
    if (is === "off") fs.appendFileSync(config, '\n[plugins."isoplan@isoplan"]\nenabled = false\n');
    if (is === "removed") fs.rmSync(plugin, { recursive: true });
    asOfOld(home);
    if (is === "gone" || is === "away") fs.renameSync(path.dirname(home), `${path.dirname(home)}-moved`);
  }

  let isStopped = false;
  const inBackground = (options: Pick<UninstallOptions, "loginItem"> = {}) => uninstallInBackground(c.paths, { recheckMs: 0, ownParts: { codex: codexOwnParts(claudeDir) }, ...options });
  const start = async (args: string[]) => {
    if (args.includes("--uninstall")) await inBackground();
    else isStopped = true;
  };
  return {
    ...c,
    all,
    inBackground,
    isStopped: () => isStopped,
    hasHooks: (home: string) => fs.existsSync(path.join(home, "hooks.json")) && fs.readFileSync(path.join(home, "hooks.json"), "utf8").includes("isoplan"),
    /** A prompt in Claude Code, whose hook notices what was removed. */
    prompt: async () => {
      if (Object.values(await agentStates(c.paths)).includes("uninstalled")) await inBackground();
    },
    /** The app's look, each minute. */
    look: async () => {
      if (!fs.existsSync(path.join(c.isoplan, "runner"))) return;
      await takeOutWhereOff(claudeDir);
      await takeOutWhereGone(claudeDir, 0);
      if (!(await uninstallIfGone(c.paths, start))) await stopIfAllOff(c.paths, start);
    },
  };
}
