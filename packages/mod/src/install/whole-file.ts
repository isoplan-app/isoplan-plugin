// Files another program reads or owns, written whole: Claude Code's settings.json, Codex's
// hooks.json and config.toml, and Isoplan's own copies and records. The text goes to a file beside
// the target, which is then moved over it, so a reader never sees half of one.

import fs from "node:fs/promises";
import path from "node:path";

export type Json = Record<string, unknown>;

/** A JSON file as an object; {} when there is none yet. A leading byte order mark is skipped. Throws when it isn't a JSON object, so a file that can't be merged into is left alone. */
export async function readSettings(file: string): Promise<Json> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${file} isn't valid JSON; left it alone`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${file} isn't a JSON object; left it alone`);
  return value as Json;
}

/** Writes a JSON file whole, as two-space JSON. */
export const writeSettings = (file: string, settings: Json) => writeWhole(file, JSON.stringify(settings, null, 2) + "\n");

/** Writes `text` unless the file holds it already; true when it wrote. */
export async function writeIfChanged(file: string, text: string): Promise<boolean> {
  if ((await fs.readFile(file, "utf8").catch(() => null)) === text) return false;
  await writeWhole(file, text);
  return true;
}

/**
 * Writes `text` to a file beside the target, then moves it over the target. A symlink is followed,
 * so the link stays and the file it points at is replaced; the file's mode is kept.
 */
export async function writeWhole(file: string, text: string): Promise<void> {
  const target = await fs.realpath(file).catch(() => file);
  const mode = (await fs.stat(target).catch(() => null))?.mode;
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.isoplan-${process.pid}`;
  try {
    await fs.writeFile(temp, text);
    if (mode !== undefined) await fs.chmod(temp, mode & 0o7777);
    await moveOver(temp, target);
  } catch (err) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

// On Windows a virus scanner, or whoever reads the target, can hold either file for a moment.
const PASSING = ["EPERM", "EBUSY", "EACCES"];
const TRIES = 5;

async function moveOver(temp: string, target: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await fs.rename(temp, target);
    } catch (err) {
      if (tries >= TRIES || !PASSING.includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
      await new Promise((r) => setTimeout(r, 50 * tries));
    }
  }
}
