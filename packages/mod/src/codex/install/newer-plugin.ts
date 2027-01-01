// Which versions of the plugin Codex has, for what a session says of its own (update/version-text.ts): the
// newest it has installed, and the one its copy of the marketplace has, where that is newer still. Codex
// keeps each version in a folder named for it, and puts a new one beside the one that open sessions run
// from, or in its place; those go on with the version they opened with, so their person is told to open
// Codex again.
//
// An update installs what it fetches at once, so from a marketplace on GitHub a version is hardly ever there
// and not installed. One added from a folder is that folder, from which Codex installs nothing by itself.

import fs from "node:fs/promises";
import path from "node:path";
import { compareVersions } from "../../install/state.js";
import { tomlString } from "../../install/toml-flag.js";
import type { VersionsOnDisk } from "../../update/version-text.js";
import type { PluginFiles } from "../plugin-files.js";
import { configPath } from "./own-parts.js";

// Asked with each read of the footer, once a second.
const LOOK_MS = 10_000;

export interface NewerPlugin {
  plugin: Pick<PluginFiles, "root" | "version">;
  /** Called when there is a newer one, and again each time that changes. */
  found(versions: VersionsOnDisk): void;
  now?: () => number;
}

const readJson = async (file: string): Promise<Record<string, unknown> | null> => {
  const value: unknown = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
};

const newer = (a: string, b: string) => (compareVersions(a, b) < 0 ? b : a);

/** The version Codex's copy of the marketplace has of the plugin in `root`, `<home>/plugins/cache/<marketplace>/<plugin>/<version>`; null when it can't be read. */
async function offeredVersion(root: string): Promise<string | null> {
  const [, home, marketplace, name] = /^(.+)[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/][^\\/]+[\\/]?$/.exec(root) ?? [];
  if (!home || !marketplace) return null;
  const config = await fs.readFile(configPath(home), "utf8").catch(() => "");
  const setting = (key: string) => tomlString(config, ["marketplaces", marketplace, key]);
  const copy = setting("source_type") === "local" ? setting("source") : path.join(home, ".tmp", "marketplaces", marketplace);
  if (!copy) return null;
  // The one of its own goes before Claude Code's, as in Codex.
  const listed = ((await readJson(path.join(copy, ".agents", "plugins", "marketplace.json"))) ?? (await readJson(path.join(copy, ".claude-plugin", "marketplace.json"))))?.plugins;
  const source = Array.isArray(listed) ? (listed as { name?: unknown; source?: unknown }[]).find((one) => one?.name === name)?.source : undefined;
  const folder = typeof source === "string" ? source : (source as { path?: unknown } | undefined)?.path;
  const version = typeof folder === "string" ? (await readJson(path.join(copy, folder, ".codex-plugin", "plugin.json")))?.version : null;
  return typeof version === "string" ? version : null;
}

/** Answers what looks, though no more often than every `LOOK_MS`. It never fails. */
export function createNewerPlugin({ plugin: { root, version }, found, now = Date.now }: NewerPlugin): () => Promise<void> {
  // Otherwise it is run from a folder of its own, such as a checkout, which Codex never updates.
  const isCodexs = path.basename(root) === version;
  let lookedAt = -Infinity;
  let said = JSON.stringify({ installed: version, available: null } satisfies VersionsOnDisk);
  return async () => {
    if (!isCodexs || now() - lookedAt < LOOK_MS) return;
    lookedAt = now();
    const beside = await fs.readdir(path.dirname(root)).catch(() => null);
    // The folder is gone for a moment as Codex puts another in its place: what was said stands.
    if (!beside) return;
    const installed = beside.filter((name) => /^\d+\.\d+\.\d+/.test(name)).reduce(newer, version);
    const offered = await offeredVersion(root).catch(() => null);
    const versions: VersionsOnDisk = { installed, available: offered !== null && compareVersions(installed, offered) < 0 ? offered : null };
    const text = JSON.stringify(versions);
    if (text === said) return;
    said = text;
    found(versions);
  };
}
