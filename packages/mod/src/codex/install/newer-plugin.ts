// Whether Codex has a newer version of the plugin than the one this session's server runs. Codex keeps each
// version in a folder named for it, and puts a new one beside the one that open sessions run from, or in its
// place; those go on with the version they opened with, so their person is told to open Codex again.

import fs from "node:fs/promises";
import path from "node:path";
import { compareVersions } from "../../install/state.js";
import type { PluginFiles } from "../plugin-files.js";

// Asked with each read of the footer, once a second.
const LOOK_MS = 10_000;

export interface NewerPlugin {
  plugin: Pick<PluginFiles, "root" | "version">;
  /** Called once, when there is one. */
  found(): void;
  now?: () => number;
}

/** Answers what looks, though no more often than every `LOOK_MS`. It never fails. */
export function createNewerPlugin({ plugin: { root, version }, found, now = Date.now }: NewerPlugin): () => Promise<void> {
  // Otherwise it is run from a folder of its own, such as a checkout, which Codex never updates.
  let isOver = path.basename(root) !== version;
  let lookedAt = -Infinity;
  return async () => {
    if (isOver || now() - lookedAt < LOOK_MS) return;
    lookedAt = now();
    const beside = await fs.readdir(path.dirname(root)).catch(() => [] as string[]);
    if (isOver || !beside.some((name) => /^\d+\.\d+\.\d+/.test(name) && compareVersions(version, name) < 0)) return;
    isOver = true;
    found();
  };
}
