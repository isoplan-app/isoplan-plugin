// The processes on this machine, to find what a test's Codex started and whether any of it is still
// there afterwards. Codex starts Isoplan's server with nothing of the test's in its command, so they are
// found by who started whom, while that is still running.

import { spawnSync } from "node:child_process";
import { sleep } from "./screen.js";

export interface ProcessHere {
  pid: number;
  parent: number;
  command: string;
}

const run = (file: string, args: string[]) => spawnSync(file, args, { windowsHide: true, encoding: "utf8", maxBuffer: 1 << 26 }).stdout;
// In UTF-8: the console's own set of characters has none for what another program's command may hold, such as an arrow, and gives a control character instead.
const powershell = (script: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`]);

export function processesHere(): ProcessHere[] {
  if (process.platform !== "win32")
    return run("ps", ["-axo", "pid=,ppid=,args="])
      .split("\n")
      .flatMap((line) => {
        const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
        return pid ? [{ pid: Number(pid), parent: Number(parent), command: command! }] : [];
      });
  const all = JSON.parse(powershell("Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress")) as { ProcessId: number; ParentProcessId: number; Name: string; CommandLine: string | null }[];
  return all.map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, command: p.CommandLine ?? p.Name }));
}

/** `pids` that run, and everything they started. */
export function withDescendants(pids: number[], all = processesHere()): ProcessHere[] {
  const found = new Set(pids);
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const { pid, parent } of all) if (found.has(parent)) found.add(pid);
  }
  return all.filter(({ pid }) => found.has(pid));
}

/** Waits for `processes` to end; those that haven't after `ms` are stopped, and answered. The same number with another command is another process. */
export async function stillRunning(processes: ProcessHere[], ms: number): Promise<ProcessHere[]> {
  const left = () => {
    const now = new Map(processesHere().map((p) => [p.pid, p.command]));
    return processes.filter(({ pid, command }) => now.get(pid) === command);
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
