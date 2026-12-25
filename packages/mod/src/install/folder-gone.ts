// Whether a folder has been removed, or may only be out of reach for now, on a drive that is away: an
// uninstall removes everything of Isoplan's, so what can't be told counts as still there. It is told from
// the first folder on its path that is missing:
//   Windows: a drive that is away has no root. One mounted in a folder, or linked to, leaves a link to nothing.
//   macOS:   a drive's folder in /Volumes goes with it.
//   Linux:   the folder that a drive is mounted on stays, and is empty. On a Mac a network drive's may, too.

import fs from "node:fs/promises";
import path from "node:path";

/** True when it is there; false when it isn't, and null when that can't be told. */
export const isThere = (at: string) => fs.stat(at).then(() => true, (err: NodeJS.ErrnoException) => (err.code === "ENOENT" || err.code === "ENOTDIR" ? false : null));

/** Whether `folder` is known to have been removed. */
export async function isGone(folder: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  let missing = path.resolve(folder);
  if ((await isThere(missing)) !== false) return false;
  for (;;) {
    const holder = path.dirname(missing);
    if (holder === missing) return false;
    const has = await isThere(holder);
    if (has === null) return false;
    if (has) return !(await isPlaceOfADrive(missing, holder, platform));
    missing = holder;
  }
}

async function isPlaceOfADrive(missing: string, holder: string, platform: NodeJS.Platform): Promise<boolean> {
  // There by itself but not where it leads: a link.
  if (await fs.lstat(missing).then(() => true, (err: NodeJS.ErrnoException) => err.code !== "ENOENT")) return true;
  if (platform === "win32") return false;
  if (platform === "darwin" && holder === "/Volumes") return true;
  return fs.readdir(holder).then((names) => names.length === 0, () => true);
}
