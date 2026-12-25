// Whether the person turned Isoplan's plugin off in Codex. Codex keeps the switch in the config.toml of
// its config folder, `enabled` under [plugins."<plugin>@<marketplace>"], and leaves the plugin's folder
// where it is, so the folder alone says "installed"; `plugins` under [features] turns off every plugin.
// (Read on 0.180.0, as `codex plugin list` shows it.)
//
// Only a switch that says so counts as off. A config.toml that isn't there or can't be read, or a
// plugin loaded from a folder outside Codex's cache, which has no name there, counts as on.

import fs from "node:fs/promises";
import path from "node:path";
import { tomlFlag } from "./toml-flag.js";

/** `plugin` is the plugin's folder, <home>/plugins/cache/<marketplace>/<plugin>. */
export async function isOffInCodex(home: string, plugin: string): Promise<boolean> {
  const [, marketplace, name] = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]?$/.exec(plugin) ?? [];
  if (!marketplace) return false;
  const text = await fs.readFile(path.join(home, "config.toml"), "utf8").catch(() => "");
  return [["plugins", `${name}@${marketplace}`, "enabled"], ["features", "plugins"]].some((flag) => tomlFlag(text, flag) === false);
}
