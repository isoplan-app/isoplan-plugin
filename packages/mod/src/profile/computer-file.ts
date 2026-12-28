// This computer's id for the person's profile (computer.json): 16 random bytes made for this and
// nothing else, so accounts and an office can't match the computer they each know. It is kept when
// the key goes and when the plugin is uninstalled, so a computer connected again replaces its own
// days and never counts one twice. It goes when the person deletes their profile (counting.ts).

import { randomBytes } from "node:crypto";
import { changing, readWhole, writeWhole } from "./whole-file.js";
import { profileFiles } from "./folder.js";

/** The id, made and kept the first time it is asked for. */
export function computerIdOf(folder: string): Promise<string> {
  const file = profileFiles(folder).computer;
  return changing(file, async () => {
    const kept = (await readWhole(file))?.id;
    if (typeof kept === "string" && /^[\w-]{22}$/.test(kept)) return kept;
    const id = randomBytes(16).toString("base64url");
    await writeWhole(file, { v: 1, id });
    return id;
  });
}

/** Keeps `id` as this computer's, the one its key was just made for. */
export function keepComputerId(folder: string, id: string): Promise<void> {
  const file = profileFiles(folder).computer;
  return changing(file, async () => {
    if ((await readWhole(file))?.id !== id) await writeWhole(file, { v: 1, id });
  });
}
