// The Codex programs that run on this computer now, of this user: its windows, and the background server
// most of them share. Asked of the system by one hidden command, which takes about half a second on
// Windows; nothing here ends or signals one.

import { runHidden, type Run } from "../../runner/processes.js";

export interface CodexProcess {
  pid: number;
  /** The process itself, whatever number is given again after it: its number and when it started. */
  key: string;
  /** What it was started to do: `app-server` holds other windows' sessions, "" is a window. */
  subcommand: string;
}

/** Those Isoplan or Codex itself starts, which show nobody anything. Any other is taken for a window. */
const SHOWS_NOTHING = new Set(["app-server", "exec", "e", "queue", "mcp-server", "plugin"]);

export const isWindow = ({ subcommand }: Pick<CodexProcess, "subcommand">): boolean => !SHOWS_NOTHING.has(subcommand);

const WINDOWS_SCRIPT =
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name = 'codex.exe'\" | Where-Object { $_.CommandLine -and $_.CreationDate } | ForEach-Object { \"$($_.ProcessId) $($_.CreationDate.ToUniversalTime().Ticks) $($_.CommandLine -replace '\\s+', ' ')\" }";

export const listCommand = (platform: NodeJS.Platform, uid: number): string[] =>
  platform === "win32" ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT] : ["ps", "-x", "-ww", "-U", String(uid), "-o", "pid=,lstart=,command="];

// A number, when it started (one word on Windows; `Thu Dec 25 06:36:46 2026` from ps), and its command line.
const LINE = /^\s*(\d+)\s+(\d{10,}|\S+\s+\S+\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/;
// Its program, which may be in quotes and have spaces in its path, and what it was started with.
const PROGRAM = /^"?(?:[^"]*?[\\/])?codex(?:\.exe)?"?(?:\s+(.*))?$/i;
/** Settings given for that one run, before what it is to do. */
const SETTINGS = /^(?:(?:-c|--config)[\s=](?:"[^"]*"|\S+)\s*)+/;

export function parseCodexProcesses(stdout: string): CodexProcess[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const [, pid, started, command] = LINE.exec(line) ?? [];
    const program = command === undefined ? null : PROGRAM.exec(command);
    if (!program) return [];
    const [word = ""] = (program[1] ?? "").replace(SETTINGS, "").split(/\s/);
    return [{ pid: Number(pid), key: `${pid} ${started}`, subcommand: word.startsWith("-") ? "" : word }];
  });
}

// .NET counts in tenths of a microsecond from the year 1; ps says it in the computer's own time.
const EPOCH_TICKS = 621_355_968_000_000_000n;

/** When it started, in ms; NaN when that can't be read. */
export function startedAt({ key }: Pick<CodexProcess, "key">): number {
  const at = key.slice(key.indexOf(" ") + 1);
  return /^\d+$/.test(at) ? Number((BigInt(at) - EPOCH_TICKS) / 10_000n) : Date.parse(at);
}

/** Null when the system couldn't be asked. */
export async function codexProcesses({ platform = process.platform, uid = process.getuid?.() ?? -1, run = runHidden }: { platform?: NodeJS.Platform; uid?: number; run?: Run } = {}): Promise<CodexProcess[] | null> {
  const out = await run(listCommand(platform, uid));
  return out === null ? null : parseCodexProcesses(out);
}
