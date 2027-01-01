// What the kit takes for a test's own processes, as it stops those that are left: never a program that
// was there before the test, whatever its parent's number says.

import { spawn } from "node:child_process";
import { expect, test } from "vitest";
import { processesHere, thoseRunning, withDescendants, type ProcessHere } from "./processes.js";

const at = (pid: number, parent: number, started: number | null): ProcessHere => ({ pid, parent, command: `program ${pid}`, started });

test("a program from before the test is never its own, though its long-gone parent had the number one of the test's has now", () => {
  const all = [at(10, 1, 1000), at(11, 10, 1001), at(12, 11, 1002), at(20, 10, 5), at(21, 20, 6), at(22, 10, 999), at(23, 10, null)];
  expect(withDescendants([10], 990, all).map(({ pid }) => pid)).toEqual([10, 11, 12]);
  // The number of a window that closed may be another program's by now.
  expect(withDescendants([20], 990, all)).toEqual([]);
});

test("a window that closed is gone, though another test's process has its number now", () => {
  const all = [at(10, 1, 1000), at(12, 1, 9000), at(13, 1, null)];
  const windows = [{ pid: 10, startedBy: 1040 }, { pid: 11, startedBy: 1050 }, { pid: 12, startedBy: 1060 }, { pid: 13, startedBy: 1070 }];
  expect(thoseRunning(windows, all).map(({ pid }) => pid)).toEqual([10]);
});

test("a process started here is found with its start, as a child of this one", async () => {
  const since = Date.now();
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "→"], { windowsHide: true, stdio: "ignore" });
  const startedBy = Date.now();
  try {
    await expect.poll(() => processesHere().find(({ pid }) => pid === child.pid)?.command, { timeout: 20_000 }).toContain("→");
    const all = processesHere();
    expect(thoseRunning([{ pid: child.pid!, startedBy }], all)).toHaveLength(1);
    expect(withDescendants([child.pid!], since - 1000, all).map(({ pid }) => pid)).toContain(child.pid);
    // A Mac doesn't say when; it needs no telling there (processes.ts).
    if (process.platform === "win32") expect(withDescendants([child.pid!], Date.now() + 1000, all)).toEqual([]);
  } finally {
    child.kill();
  }
});
