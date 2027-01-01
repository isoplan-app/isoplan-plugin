// The plugin's own files, read whole as this process starts. Codex removes the folder of the version that
// runs as soon as it updates the plugin, though its sessions go on, so nothing in it may be read later.
// What outlives it is the app's copy, beside which its settings and prompts are (install/runner-copy.ts).

import fs from "node:fs";
import path from "node:path";
import type { ConfigIo } from "../data-layer/config.js";
import { RUNNER_FILES } from "../install/runner-copy.js";

export interface PluginFiles {
  root: string;
  version: string;
  /** A file's text by its path in the plugin, such as `prompts/brief.md`; it throws for one that wasn't there. */
  text(file: string): string;
  /** Reads through `io`, but the plugin's own files from here. */
  over(io: ConfigIo): ConfigIo;
}

/** What `$isoplan:multiplayer` and `$isoplan:handover` ask of the agent, for one that Codex doesn't add it to (prompt/while-you-work.ts). */
export const MULTIPLAYER_SKILL = "codex/skills/multiplayer/SKILL.md";
export const HANDOVER_SKILL = "codex/skills/handover/SKILL.md";
const MANIFEST = ".codex-plugin/plugin.json";

export function readPluginFiles(root: string): PluginFiles {
  const texts = new Map<string, string>();
  for (const file of [MANIFEST, MULTIPLAYER_SKILL, HANDOVER_SKILL, ...RUNNER_FILES.filter((f) => !f.startsWith("dist/"))]) {
    try {
      texts.set(path.join(root, file), fs.readFileSync(path.join(root, file), "utf8"));
    } catch {
      // Whoever needs it says so.
    }
  }
  const text = (file: string) => {
    const kept = texts.get(path.join(root, file));
    if (kept === undefined) throw new Error(`${file} wasn't in Isoplan's plugin as this session started`);
    return kept;
  };
  const version = () => {
    try {
      const { version } = JSON.parse(text(MANIFEST)) as { version?: unknown };
      return typeof version === "string" ? version : "0.0.0";
    } catch {
      return "0.0.0";
    }
  };
  return {
    root,
    version: version(),
    text,
    over: (io) => ({
      stat: (file) => {
        const kept = texts.get(path.normalize(file));
        return kept === undefined ? io.stat(file) : { isDir: false, mtimeMs: 0, size: kept.length };
      },
      read: (file) => texts.get(path.normalize(file)) ?? io.read(file),
    }),
  };
}
