// The profile's small JSON files, read whole and written whole: a reader never sees half of one, and
// one process changes a file at a time, since sessions, the link handler and the Isoplan app all
// write here.

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { alive, releaseLock, takeLock } from "../wake/lock.js";

/** A write lock is free once this old (its holder has gone), and waited for at most this long. */
const FRESH_MS = 10 * 1000;
const WAIT_MS = 15 * 1000;
const BUSY = ["EPERM", "EBUSY", "EACCES"];
const codeOf = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code ?? "";

/** On Windows a reader that has the file open makes a change to it fail for a moment. */
async function patiently<T>(change: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await change();
    } catch (err) {
      if (tries >= 5 || !BUSY.includes(codeOf(err))) throw err;
      await new Promise((r) => setTimeout(r, 50 * (tries + 1)));
    }
  }
}

/** The file's object, or null when there is none or it isn't one. Rejects when it is there and can't be read. */
export async function readWhole(file: string): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await patiently(() => fs.readFile(file, "utf8"));
  } catch (err) {
    if (codeOf(err) === "ENOENT") return null;
    throw err;
  }
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Written for its user only: on Windows the mode does nothing, and the file takes its folder's permissions. */
export async function writeWhole(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    await patiently(() => fs.rename(temp, file));
  } catch (err) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

export const removeFile = (file: string): Promise<void> => patiently(() => fs.rm(file, { force: true }));

/** Whether the file is there. A file that can't be looked at counts as there, so nothing is thrown away on a guess. */
export const isThere = (file: string): Promise<boolean> =>
  fs.stat(file).then(
    () => true,
    (err) => codeOf(err) !== "ENOENT",
  );

// One change at a time per file within this process; the lock beside it keeps other processes out.
const queues = new Map<string, Promise<unknown>>();

/** Whether a new file can be made beside `file`. */
async function canWriteBeside(file: string): Promise<boolean> {
  const probe = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    await patiently(() => fs.writeFile(probe, "", { flag: "wx" }));
    await removeFile(probe);
    return true;
  } catch {
    return false;
  }
}

/** Runs `change` while no other process or caller is changing `file`. Rejects within a second where nothing can be written. */
export function changing<T>(file: string, change: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const run = async () => {
    const until = Date.now() + WAIT_MS;
    let isWritable = false;
    // On Windows a lock being removed is refused for a moment, as a folder that can't be written is for good.
    const refused = async (err: unknown): Promise<false> => {
      if (!BUSY.includes(codeOf(err)) || !(isWritable ||= await canWriteBeside(file))) throw err;
      return false;
    };
    while (!(await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: FRESH_MS }).catch(refused))) {
      if (Date.now() > until) throw new Error(`couldn't take ${path.basename(lock)} in ${WAIT_MS / 1000} s`);
      await new Promise((r) => setTimeout(r, 25));
    }
    try {
      return await change();
    } finally {
      await releaseLock(lock, process.pid).catch(() => {});
    }
  };
  const next = (queues.get(file) ?? Promise.resolve()).then(run, run);
  queues.set(file, next.catch(() => {}));
  return next;
}
