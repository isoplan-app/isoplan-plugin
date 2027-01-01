// The version of the plugin this session runs, and the others its pipe's end finds on disk
// (update/plugin-versions.ts), as the status line says them. The session's own is read as this module
// loads, and never again: a plugin loaded in place has its folder updated under an open session, which
// goes on with what it loaded until /reload-plugins loads this module anew.

import { canSwitch, versionText, type SessionVersions, type VersionsOnDisk } from "../update/version-text.js";
import type { Host } from "./host.js";

const ENABLE_TEXT = "use /reload-plugins to enable it";

const versions: SessionVersions = { active: null, installed: null, available: null, isOutdated: false };

/** Never fails: a build without $.fs.read, or a folder that is gone, leaves the version unsaid. */
export async function readActiveVersion($: Host): Promise<void> {
  try {
    const { version } = JSON.parse(await $.fs.read!(`${$.plugin.root.replace(/\\/g, "/")}/.claude-plugin/plugin.json`)) as { version?: unknown };
    if (typeof version === "string" && version) versions.active = version;
  } catch {
    // Unsaid.
  }
}

export function versionsCame({ installed, available }: VersionsOnDisk): void {
  Object.assign(versions, { installed, available });
}

/** The runner, or this copy's folder having gone, says that another version is on disk. */
export function newerIsInstalled(): void {
  versions.isOutdated = true;
}

/** What the status line says of the version beside `text`, which may already ask for /reload-plugins. With no `text`, as in a repo no office takes, only a version to switch to is said. */
export function versionBeside(text: string | undefined, { asksToReload = false } = {}): string | undefined {
  if (text === undefined && !canSwitch(versions)) return undefined;
  return versionText(asksToReload ? { active: versions.active, installed: null, available: null, isOutdated: false } : versions, ENABLE_TEXT);
}
