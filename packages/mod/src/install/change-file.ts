// Changing a file that isn't Isoplan's alone, as Codex's hooks.json and config.toml: other tools, the
// person and Codex itself write there too, whenever they like. So it is changed only when there is
// something to change, from its text as it is that moment, with the file as it was kept beside it.

import fs from "node:fs/promises";
import { writeWhole } from "./whole-file.js";

// What Windows answers while another program has the file open, for a moment.
const BUSY = ["EPERM", "EBUSY", "EACCES"];
const TRIES = 5;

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
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("it isn't written in UTF-8");
  return text;
}

/**
 * Writes what `change` makes of the file's text (null: no file, and none any more), and true when that
 * changed it. With `backup`, that file then holds what this one held. When another program writes the
 * file meanwhile, `change` is asked again.
 */
export async function changeFile(file: string, change: (text: string | null) => string | null, backup?: string): Promise<boolean> {
  for (let tries = 1; ; tries++) {
    try {
      const was = await readPersonsFile(file);
      const now = change(was);
      if (now === was) return false;
      if (backup && was !== null) await fs.copyFile(file, backup);
      if ((await readPersonsFile(file)) !== was) throw new Error("another program keeps changing it");
      if (now === null) await fs.rm(file, { force: true });
      else await writeWhole(file, now);
      return true;
    } catch (err) {
      const isPassing = BUSY.includes((err as NodeJS.ErrnoException).code ?? "") || String((err as Error).message).startsWith("another program");
      if (!isPassing || tries >= TRIES) throw err;
      await new Promise((r) => setTimeout(r, 50 * tries));
    }
  }
}
