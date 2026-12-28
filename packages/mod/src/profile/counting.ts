// Whether this computer counts its person's usage. It does from the start, connected or not
// (Contract D section 6), until the person deletes their profile or their account: then what was
// counted is deleted and nothing more is, until they connect the computer again. stopped.json says so.

import { dropAccount } from "./account-file.js";
import { profileFiles } from "./folder.js";
import { changing, isThere, removeFile, writeWhole } from "./whole-file.js";

/** Whether counting is stopped: whatever counts asks this before each pass, and before it writes. */
export async function countingStopped(folder: string): Promise<boolean> {
  const files = profileFiles(folder);
  // A key means the computer was connected again since, even if stopped.json couldn't be removed.
  return (await isThere(files.stopped)) && !(await isThere(files.account));
}

export const countAgain = (folder: string): Promise<void> => removeFile(profileFiles(folder).stopped);

/** The person deleted their profile: stops counting, and deletes the key and all that was counted. Nothing when they have connected again since. */
export async function forgetProfile(folder: string, key: string, now: Date): Promise<boolean> {
  const files = profileFiles(folder);
  const dropped = await dropAccount(folder, key, async () => {
    await writeWhole(files.stopped, { v: 1, since: now.toISOString() });
    // Its days are gone from accounts, so the id has nothing left to keep from being counted twice.
    await removeFile(files.computer);
  });
  if (dropped) await deleteCounts(folder);
  return dropped;
}

/** Deletes what was counted; run again while counting is stopped, in case a count was being written meanwhile, so it writes nothing where nothing is left. */
export async function deleteCounts(folder: string): Promise<void> {
  const files = profileFiles(folder);
  for (const file of [files.handovers, files.drivenSessions, files.offer]) if (await isThere(file)) await changing(file, () => removeFile(file));
  // Beside each, the damaged one usage/files.ts may have set aside.
  for (const file of [files.totals, files.history, files.totalsSetAside, files.historySetAside, files.sent]) await removeFile(file);
}
