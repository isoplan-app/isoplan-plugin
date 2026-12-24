// Where Codex is on this computer, <claude dir>/isoplan/codex.json: how to run it, and its own folder.
// Isoplan's MCP server writes it, since Codex started that and it knows; the runner reads it to queue a
// line in a session (codex-queue.ts) and to ask one a question, with the same Codex the person uses.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export interface CodexRecord {
  /**
   * What runs Codex: its binary, or a program and the script it runs, each an absolute path. Never a
   * `.cmd` or a shell line: on Windows neither can be started without a shell.
   */
  command: string[];
  /** Its own folder, CODEX_HOME. */
  home: string;
}

export const codexRecordPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex.json");

/** The record; null when there is none that can be used. */
export async function readCodexRecord(claudeDir: string): Promise<CodexRecord | null> {
  try {
    const { command, home } = JSON.parse(await fs.readFile(codexRecordPath(claudeDir), "utf8")) as Partial<CodexRecord>;
    const isUsable = Array.isArray(command) && command.length > 0 && command.every((c) => typeof c === "string" && path.isAbsolute(c)) && !/\.(?:cmd|bat|ps1)$/i.test(command[0]!);
    return isUsable && typeof home === "string" && path.isAbsolute(home) ? { command, home } : null;
  } catch {
    return null;
  }
}

/** Writes it whole, when it says something else. */
export async function writeCodexRecord(claudeDir: string, record: CodexRecord): Promise<void> {
  const file = codexRecordPath(claudeDir);
  const text = JSON.stringify({ command: record.command, home: record.home }) + "\n";
  if ((await fs.readFile(file, "utf8").catch(() => null)) === text) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(temp, text);
  await fs.rename(temp, file);
}
