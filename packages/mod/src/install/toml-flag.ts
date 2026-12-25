// One true or false setting out of a TOML file, for Codex's config.toml.

import { isUnder, readToml, settingsIn } from "./toml-text.js";

/** The setting at `wanted`, each part of its key by itself; null when the text doesn't say, or can't be read as TOML. */
export function tomlFlag(text: string, wanted: readonly string[]): boolean | null {
  try {
    const found = settingsIn(readToml(text)).filter(({ name }) => name.length === wanted.length && isUnder(name, wanted));
    return found.at(-1)?.key.value.isTrue ?? null;
  } catch {
    return null;
  }
}
