// Changing a file that isn't Isoplan's alone, as Codex's hooks.json and config.toml: other tools, the
// person and Codex itself write there too, whenever they like, and no lock is known to all of them. So
// it is changed only when there is something to change, from its text once nobody is writing it
// (quiet-file.ts), and only while it still has that text, looked at right before each try to replace it.
//
// What is left is the instant between that look and the replacing. On Windows a file that another
// program has open isn't replaced at all. Elsewhere it is, and what that program writes into it goes with
// the old one: its own change is lost then, never the rest of the file.

import fs from "node:fs/promises";
import path from "node:path";
import { KEEPS_CHANGING, readPersonsFile, readQuietFile } from "./quiet-file.js";
import { clearLeftCopies, writeWhole } from "./whole-file.js";

// What Windows answers while another program has the file open, for a moment.
const BUSY = ["EPERM", "EBUSY", "EACCES"];
const TRIES = 5;
/** In all, as whoever else puts Isoplan in place waits for this. */
const GIVE_UP_MS = 10_000;

class ChangedMeanwhile extends Error {}

export interface KeptBeside {
  /** The file that keeps the text as it was. */
  file: string;
  /** Whether a text has something of Isoplan's in it already: it isn't the person's from before then, and isn't kept. */
  hasOurs(text: string): boolean;
}

/**
 * Writes what `change` makes of the file's text (null: no file, and none any more), and true when that
 * changed it. `backup` then holds the text as it was before Isoplan. When another program writes the
 * file meanwhile, `change` is asked again.
 */
export async function changeFile(file: string, change: (text: string | null) => string | null, backup?: KeptBeside): Promise<boolean> {
  const until = Date.now() + GIVE_UP_MS;
  for (const one of backup ? [file, backup.file] : [file]) await clearLeftCopies(one);
  for (let tries = 1; ; tries++) {
    try {
      const was = await readQuietFile(file, until);
      const now = change(was);
      if (now === was) return false;
      const isStill = async () => {
        if ((await readPersonsFile(file).catch(() => undefined)) !== was) throw new ChangedMeanwhile(KEEPS_CHANGING);
      };
      await notALinkToNothing(file);
      if (now !== null) await notReadOnly(file);
      // A copy of nothing would only take the place of a good one.
      if (backup && was?.trim() && !backup.hasOurs(was)) await writeWhole(backup.file, was, { mode: (await fs.stat(file)).mode });
      if (now === null) {
        await isStill();
        await fs.rm(file, { force: true });
      } else await writeWhole(file, now, { before: isStill });
      return true;
    } catch (err) {
      const isPassing = err instanceof ChangedMeanwhile || BUSY.includes((err as NodeJS.ErrnoException).code ?? "");
      if (!isPassing || tries >= TRIES || Date.now() > until) throw err;
      await new Promise((r) => setTimeout(r, 50 * tries));
    }
  }
}

/** A link whose file isn't there, as to a dotfiles folder on a drive that is away, would be replaced by a file of its own. */
async function notALinkToNothing(file: string): Promise<void> {
  const isLink = await fs.lstat(file).then((stat) => stat.isSymbolicLink(), () => false);
  if (!isLink || (await fs.stat(file).then(() => true, () => false))) return;
  throw new Error(`it is a link to ${path.resolve(path.dirname(file), await fs.readlink(file))}, which isn't there now`);
}

/** Windows never has a read-only file replaced, however often it is tried, though Node.js removes one. Elsewhere that is the folder's to say. */
async function notReadOnly(file: string): Promise<void> {
  if (process.platform !== "win32") return;
  const mode = await fs.stat(file).then((stat) => stat.mode, () => null);
  if (mode !== null && !(mode & 0o200)) throw new Error("it is read-only");
}
