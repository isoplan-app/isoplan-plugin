// One setting out of a TOML file, for Codex's config.toml. Null when the text doesn't say, or can't be read as TOML.

import { isUnder, readToml, settingsIn, type TomlValue } from "./toml-text.js";

function valueAt(text: string, wanted: readonly string[]): TomlValue | null {
  try {
    const found = settingsIn(readToml(text)).filter(({ name }) => name.length === wanted.length && isUnder(name, wanted));
    return found.at(-1)?.key.value ?? null;
  } catch {
    return null;
  }
}

/** The true or false setting at `wanted`, each part of its key by itself. */
export const tomlFlag = (text: string, wanted: readonly string[]): boolean | null => valueAt(text, wanted)?.isTrue ?? null;

/** The same for one whose value is a word in quotes. */
export const tomlString = (text: string, wanted: readonly string[]): string | null => valueAt(text, wanted)?.text ?? null;

/** Whether the file has a table or a setting `wanted`, or anything in one; null when the text can't be read as TOML. */
export function isInToml(text: string, wanted: readonly string[]): boolean | null {
  try {
    const tables = readToml(text);
    return [...tables, ...settingsIn(tables)].some(({ name }) => isUnder(name, wanted));
  } catch {
    return null;
  }
}
