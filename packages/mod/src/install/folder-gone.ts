// Whether a folder that isn't there has been removed, or may only be out of reach for now, on a drive that
// is away: an uninstall removes everything of Isoplan's, so what can't be told counts as still there. The
// path alone can't say: by then the drive's letter, or its name in /Volumes, may be another's, and the
// folder that it is mounted on may stay behind, empty or not. So which drive it is on is asked while it is
// there, and recorded: one on the drive of Isoplan's own folder can't be away while Isoplan looks for it.

import fs from "node:fs/promises";
import path from "node:path";

/** True when it is there; false when it isn't, and null when that can't be told. */
export const isThere = (at: string) => fs.stat(at).then(() => true, (err: NodeJS.ErrnoException) => (err.code === "ENOENT" || err.code === "ENOTDIR" ? false : null));

/** Whether `folder` is on another drive than `own` is; true, too, when that can't be told. */
export async function isOnOtherDrive(own: string, folder: string): Promise<boolean> {
  const [a, b] = await Promise.all([own, folder].map((at) => fs.stat(at, { bigint: true }).then((stat) => stat.dev, () => null)));
  return a === null || a !== b;
}

/** Whether a link is in the way to `folder`, which isn't there, that leads nowhere now: its drive may be away, or it was put there since the folder was recorded. */
export async function isBehindDeadLink(folder: string): Promise<boolean> {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    // There by itself, but not where it leads.
    if (await fs.lstat(at).then(() => true, () => false)) return (await isThere(at)) === false;
    if (path.dirname(at) === at) return false;
  }
}
