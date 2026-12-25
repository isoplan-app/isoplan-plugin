// A copy of git's index, to build a commit in without touching the person's own.
//
// Git takes a file it knows for unchanged when its size and times are as the index has them. One written
// in the same instant as the index can have both and still be changed, so git reads any file that isn't
// older than the index itself. On macOS and Linux a copy is dated now, so newer than such a file, and git
// would leave its change out (seen on Linux, where the clock of files moves on every 4 ms or so). So the
// copy is dated to the second the real one was written in: whatever was written since then is read.

import fs from "node:fs/promises";

/** Copies the index `from` to `to`; false when it can't be, as where there is none yet. */
export async function copyIndex(from: string, to: string): Promise<boolean> {
  try {
    const written = Math.floor((await fs.stat(from)).mtimeMs / 1000);
    await fs.copyFile(from, to);
    await fs.utimes(to, written, written);
    return true;
  } catch {
    return false;
  }
}
