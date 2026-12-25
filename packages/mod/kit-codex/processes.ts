// The processes on this machine, to find what a test's Codex started and whether any of it is still
// there afterwards. Codex starts Isoplan's server with nothing of the test's in its command, so they are
// found by who started whom, while that is still running.
//
// What is found is stopped, and this is a person's own computer: a process counts only when it started
// after the test did, and after the one it says started it. Windows keeps the number of a parent that is
// long gone, and gives that number to a new process: one of the test's then looks like the parent of a
// program the person opened days ago.

import { spawnSync } from "node:child_process";
import { sleep } from "./screen.js";

export interface ProcessHere {
  pid: number;
  parent: number;
  command: string;
  /** When it started, in ms; null where that isn't known, which is never one of the test's. A Mac gives an orphan another parent, so there it isn't asked. */
  started: number | null;
}

const run = (file: string, args: string[], env = process.env) => spawnSync(file, args, { windowsHide: true, encoding: "utf8", maxBuffer: 1 << 26, env }).stdout;
// In UTF-8: the console's own set of characters has none for what another program's command may hold, such as an arrow, and gives a control character instead. So does ps where no language is set.
const UTF8 = { LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" };
const powershell = (script: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`]);

export function processesHere(): ProcessHere[] {
  if (process.platform !== "win32")
    return run("ps", ["-axo", "pid=,ppid=,args="], { ...process.env, ...UTF8 })
      .split("\n")
      .flatMap((line) => {
        const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
        return pid ? [{ pid: Number(pid), parent: Number(parent), command: command!, started: Infinity }] : [];
      });
  const all = JSON.parse(powershell("Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n='Started';e={if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }}} | ConvertTo-Json -Compress")) as { ProcessId: number; ParentProcessId: number; Name: string; CommandLine: string | null; Started: number | null }[];
  return all.map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, command: p.CommandLine ?? p.Name, started: p.Started }));
}

/** A process the test started itself. */
export interface Started {
  pid: number;
  /** A moment just after it started, in ms. */
  startedBy: number;
}

/** Those of `mine` that run. Windows soon gives the number of one that ended to a new process, which with other tests at work is likely one of theirs. */
export const thoseRunning = (mine: Started[], all: ProcessHere[]): Started[] => mine.filter(({ pid, startedBy }) => all.some((p) => p.pid === pid && (p.started === Infinity || (p.started !== null && p.started <= startedBy))));

/** Those of `pids` that started since `since` (ms) and run, and everything they started. */
export function withDescendants(pids: number[], since: number, all = processesHere()): ProcessHere[] {
  const found = new Map<number, ProcessHere>();
  const later = all.filter(({ started }) => started !== null && started >= since);
  for (const p of later) if (pids.includes(p.pid)) found.set(p.pid, p);
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const p of later) {
      const parent = found.get(p.parent);
      if (parent && p.started! >= parent.started!) found.set(p.pid, p);
    }
  }
  return [...found.values()];
}

/** Waits for `processes` to end; those that haven't after `ms` are stopped, and answered. The same number with another command or start is another process. */
export async function stillRunning(processes: ProcessHere[], ms: number): Promise<ProcessHere[]> {
  const left = () => {
    const now = new Map(processesHere().map((p) => [p.pid, p]));
    return processes.filter(({ pid, command, started }) => now.get(pid)?.command === command && now.get(pid)?.started === started);
  };
  let running = left();
  for (const end = Date.now() + ms; running.length && Date.now() < end; running = left()) await sleep(500);
  for (const { pid } of running) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended just now.
    }
  }
  return running;
}

/** Those of `processes` that have a window on the screen; none on a Mac, where nothing Isoplan starts could. */
export function withWindows(processes: ProcessHere[]): ProcessHere[] {
  if (process.platform !== "win32") return [];
  const owners = powershell(`Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Windows {
  delegate bool Each(IntPtr window, IntPtr _);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr _);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  public static List<uint> Owners() {
    var owners = new List<uint>();
    EnumWindows((window, _) => { uint process; GetWindowThreadProcessId(window, out process); if (IsWindowVisible(window)) owners.Add(process); return true; }, IntPtr.Zero);
    return owners;
  }
}
"@
[Windows]::Owners() -join ","`);
  const shown = new Set(owners.trim().split(",").map(Number));
  if (!shown.size) throw new Error("no window at all was found, so this can't tell");
  return processes.filter(({ pid }) => shown.has(pid));
}
