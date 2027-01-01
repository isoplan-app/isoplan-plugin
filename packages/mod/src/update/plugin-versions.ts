// Which versions of the plugin are on this computer's disk, for the status line (version-text.ts):
// the one installed, which a session loads as it starts or at /reload-plugins, and the one Claude
// Code's copy of the marketplace offers. Read from files alone: the update check (update.ts) and
// Claude Code's own are what bring the marketplace's copy up to date.
//
// A plugin loaded in place (a checkout, --plugin-dir, a marketplace added from a local folder) is
// installed in the folder it runs from, whose version changes under an open session.

import fs from "node:fs/promises";
import path from "node:path";
import { compareVersions, newestDataLayer, pluginIdOf } from "../install/state.js";
import type { VersionsOnDisk } from "./version-text.js";

// How often it looks.
const LOOK_MS = 10_000;

export interface PluginCopy {
  /** Claude Code's plugins folder. */
  plugins: string;
  /** dist/data-layer.js in the copy the session runs, which names the copy (install/state.ts). */
  self: string;
  /** The session's folder, for installs at project or local scope. */
  cwd: string;
}

const readJson = async (file: string): Promise<Record<string, unknown> | null> => {
  const value: unknown = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
};

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** The version the plugin in `folder` names; null when it names none or can't be read. */
const versionIn = async (folder: string): Promise<string | null> => text((await readJson(path.join(folder, ".claude-plugin", "plugin.json")))?.version);

/** The version Claude Code's copy of the marketplace has of the plugin `id`, `<plugin>@<marketplace>`. */
async function offeredVersion(plugins: string, id: string): Promise<string | null> {
  const at = id.lastIndexOf("@");
  const known = (await readJson(path.join(plugins, "known_marketplaces.json")))?.[id.slice(at + 1)] as { installLocation?: unknown } | undefined;
  const marketplace = text(known?.installLocation);
  if (!marketplace) return null;
  const listed = (await readJson(path.join(marketplace, ".claude-plugin", "marketplace.json")))?.plugins;
  const entry = Array.isArray(listed) ? (listed as { name?: unknown; source?: unknown }[]).find((one) => one?.name === id.slice(0, at)) : undefined;
  const source = text(entry?.source);
  return source && versionIn(path.join(marketplace, source));
}

export async function versionsOnDisk({ plugins, self, cwd }: PluginCopy): Promise<VersionsOnDisk> {
  const newest = await newestDataLayer(plugins, self, cwd).catch(() => self);
  const installed = await versionIn(path.dirname(path.dirname(newest)));
  const id = pluginIdOf(plugins, self);
  const offered = installed && id ? await offeredVersion(plugins, id) : null;
  return { installed, available: installed && offered && compareVersions(installed, offered) < 0 ? offered : null };
}

export interface VersionsWatch extends PluginCopy {
  /** Called with the versions at once, and again each time one changes. */
  changed(versions: VersionsOnDisk): void;
  lookMs?: number;
}

/** Looks for as long as the process lives; its timers never keep it up. The function returned stops it. */
export function watchPluginVersions({ changed, lookMs = LOOK_MS, ...copy }: VersionsWatch): () => void {
  let said = "";
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const look = async () => {
    const versions = await versionsOnDisk(copy);
    const now = JSON.stringify(versions);
    // A file being replaced can't be read for a moment: what was said stands.
    if (stopped || now === said || (said && versions.installed === null)) return;
    said = now;
    changed(versions);
  };
  const next = () =>
    void look()
      .catch(() => {})
      .finally(() => {
        if (!stopped) (timer = setTimeout(next, lookMs)).unref();
      });
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
