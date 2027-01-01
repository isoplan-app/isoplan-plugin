// Reading a file that other programs write as well, once none of them is in the middle of it. Most write
// a file by opening it, which empties it, and filling it some milliseconds later: read in between, a
// person's whole config.toml is a file with nothing in it. No system says that a file is being written,
// but each of those steps sets its time, so a file is taken as it is only once that is a while ago.
//
// It can't see a program that has read the file and is about to write it, nor one that holds an emptied
// file for longer than BLANK_MS.

import fs from "node:fs/promises";

const QUIET_MS = 300;
/** For a file with nothing in it, or none at all, which is seldom what its person means it to be. */
const BLANK_MS = 2000;
const GONE_MS = 300;

export const KEEPS_CHANGING = "another program keeps changing it";

class NotUtf8 extends Error {}

/** The file's text, null when there is none. Throws for one that isn't UTF-8, which writing it again would spoil. */
export async function readPersonsFile(file: string): Promise<string | null> {
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new NotUtf8("it isn't written in UTF-8");
  return text;
}

/** The same, once it has stayed as it is for a moment. Throws when that isn't before `until`. */
export async function readQuietFile(file: string, until: number): Promise<string | null> {
  let seen: { text: string | NotUtf8 | null; changed: number | null } | null = null;
  let since = 0;
  for (;;) {
    // Its time after its text: emptied in between, it is looked at again.
    const text = await readPersonsFile(file).catch((err: unknown) => {
      // A character may be half written.
      if (err instanceof NotUtf8) return err;
      throw err;
    });
    const changed = await fs.stat(file).then((stat) => stat.mtimeMs, () => null);
    const now = Date.now();
    if (seen === null || String(seen.text) !== String(text) || seen.changed !== changed) {
      seen = { text, changed };
      since = now;
    }
    // By its own time where that can be: a file nobody touched lately isn't waited for.
    const quietMs = Math.max(now - since, changed === null ? 0 : now - changed);
    const left = (text === null ? GONE_MS : typeof text === "string" && text.trim() === "" ? BLANK_MS : QUIET_MS) - quietMs;
    if (left <= 0) {
      if (text instanceof NotUtf8) throw text;
      return text;
    }
    if (now > until) throw new Error(KEEPS_CHANGING);
    await new Promise((r) => setTimeout(r, Math.min(left, 50)));
  }
}
