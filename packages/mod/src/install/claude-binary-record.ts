// The install's side of claude-binary.json (src/runner/claude-binary.ts): recording the `claude` binary
// it found, as `{ path, auto: true }`, and taking that record out again. One without `auto` was set
// by hand and is kept.

import fs from "node:fs/promises";
import { claudeBinaryPath } from "../runner/claude-binary.js";
import { writeIfChanged } from "./whole-file.js";

const kept = (binary: string) => `kept ${binary}, which doesn't parse: it may have been edited by hand`;

/** Records the binary `findClaude` finds, over none or an install's own; says what it changed. A hook's PATH may not name it, so it is found now. */
export async function recordClaudeBinary(claudeDir: string, findClaude?: () => Promise<string | null>): Promise<string[]> {
  const binary = claudeBinaryPath(claudeDir);
  const kind = await binaryRecord(binary);
  if (kind === "broken") return [kept(binary)];
  const claude = findClaude && (kind === "none" || kind === "auto") ? await findClaude() : null;
  return claude && (await writeIfChanged(binary, JSON.stringify({ path: claude, auto: true }, null, 2) + "\n")) ? [`recorded the claude binary at ${claude}`] : [];
}

/** Whether the record is an install's own, for an uninstall to take out; `said` when it is kept because it doesn't parse. */
export async function ownBinaryRecord(claudeDir: string): Promise<{ file: string; isOurs: boolean; said: string[] }> {
  const file = claudeBinaryPath(claudeDir);
  const kind = await binaryRecord(file);
  return { file, isOurs: kind === "auto", said: kind === "broken" ? [kept(file)] : [] };
}

// What claude-binary.json is: missing, an install's own (`auto`), set by hand, or one that
// doesn't parse, which may be a hand edit gone wrong and is left alone.
async function binaryRecord(file: string): Promise<"none" | "auto" | "hand" | "broken"> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return "none";
  }
  try {
    const record = JSON.parse(text) as { path?: unknown; auto?: unknown } | null;
    if (record?.auto === true) return "auto";
    return typeof record?.path === "string" && record.path !== "" ? "hand" : "broken";
  } catch {
    return "broken";
  }
}
