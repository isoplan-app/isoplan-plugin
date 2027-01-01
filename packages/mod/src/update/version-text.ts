// What a session says of the plugin's version: the one it runs, and in brackets a newer one, as
// available or, once it is on this computer, as installed with how to switch the session to it. The
// hooks module bundles it, so it reads no files.

/** The plugin's versions on this computer's disk (plugin-versions.ts). */
export interface VersionsOnDisk {
  /** The one a session that starts now loads; null when it can't be read. */
  installed: string | null;
  /** The one the marketplace offers here, when it is newer than `installed`. */
  available: string | null;
}

export interface SessionVersions extends VersionsOnDisk {
  /** The one this session runs; null when it couldn't be read. */
  active: string | null;
  /** Another one than `active` is known to be on disk, whether or not `installed` says which. */
  isOutdated: boolean;
}

/** Whether another version than the session's is on this computer, which the session can switch to. */
export const canSwitch = ({ active, installed, isOutdated }: SessionVersions): boolean => isOutdated || (active !== null && installed !== null && installed !== active);

/** `enable`: how the session switches to the installed version, e.g. "use /reload-plugins to enable it"; without it, only that it is installed. Undefined when there is nothing to say. */
export function versionText(versions: SessionVersions, enable?: string): string | undefined {
  const { active, installed, available } = versions;
  const newer = canSwitch(versions) ? `${installed !== null && installed !== active ? `v${installed}` : "newer version"} installed${enable ? `, ${enable}` : ""}` : available !== null && available !== active ? `v${available} available` : null;
  if (active === null) return newer ?? undefined;
  return newer === null ? `v${active}` : `v${active} (${newer})`;
}
