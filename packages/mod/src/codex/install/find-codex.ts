// Which Codex this is: the program that started this MCP server, for Isoplan's app to run the same one
// (src/runner/codex-record.ts), and to ask it about the hooks (footer/list-hooks.ts). Only its parent process
// says so for sure: what `codex` on the PATH is may be another copy, or on Windows a script that can't be
// started without a shell.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { readCodexRecord, writeCodexRecord, type CodexRecord } from "../../runner/codex-record.js";
import { readCodexFiles } from "./files-record.js";

const run = promisify(execFile);
// On a busy computer PowerShell itself takes several seconds to start.
const ASK_MS = 20000;

const ask = async (file: string, args: string[]) => (await run(file, args, { windowsHide: true, timeout: ASK_MS })).stdout.trim();

/**
 * The program process `pid` runs, on a Mac; "" when that can't be told. `ps` says only what it was started
 * as there: a full path when another program started it, and just "codex" when a person typed that in a
 * terminal. `lsof` then lists the files it runs as code, as they lie in memory, the program itself first.
 */
export async function programOnMac(pid: number, asked: typeof ask = ask): Promise<string> {
  const startedAs = await asked("/bin/ps", ["-o", "comm=", "-p", String(pid)]);
  if (path.posix.isAbsolute(startedAs) || !startedAs) return startedAs;
  return /^n(\/.*)$/m.exec(await asked("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn", "-w"]))?.[1] ?? "";
}

/** The program process `pid` runs, by its full path; null when that can't be told. */
export async function programOf(pid: number, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  try {
    const program =
      platform === "win32"
        ? await ask(path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id ${pid}).Path`])
        : platform === "linux"
          ? await fs.readlink(`/proc/${pid}/exe`)
          : await programOnMac(pid);
    return path.isAbsolute(program) && (await isThere(program)) ? program : null;
  } catch {
    return null;
  }
}

const isThere = (file: string) => fs.stat(file).then(() => true, () => false);

/**
 * How to run the Codex that started this process, with its `home`, recorded for Isoplan's app. What is
 * recorded stands for as long as it is still there and this Codex's version (`version`) and home are the
 * same, so only the first session of a new Codex asks the computer. Null when it can't be told.
 */
export async function recordRunningCodex(claudeDir: string, home: string, version: string | null, find: () => Promise<string | null> = () => programOf(process.ppid)): Promise<CodexRecord | null> {
  const known = await readCodexRecord(claudeDir);
  const recorded = (await readCodexFiles(claudeDir).catch(() => ({}) as Awaited<ReturnType<typeof readCodexFiles>>))[home];
  if (known?.home === home && version && recorded?.codex === version && (await isThere(known.command[0]!))) return known;
  const program = await find();
  // Started through something else, a test's harness say, it isn't known.
  if (!program || !/^codex/i.test(path.basename(program))) return null;
  const now = { command: [program], home };
  await writeCodexRecord(claudeDir, now);
  return now;
}
