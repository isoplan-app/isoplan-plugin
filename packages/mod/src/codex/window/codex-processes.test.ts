// Codex's windows among the programs of a computer, as Windows and a Mac list them.

import { expect, test } from "vitest";
import { codexProcesses, isWindow, listCommand, parseCodexProcesses, startedAt } from "./codex-processes.js";

const windows = (stdout: string) => parseCodexProcesses(stdout).filter(isWindow).map(({ pid }) => pid);

test("on Windows, windows are told from the background server and from what Isoplan runs", () => {
  const list = [
    '101 639022234061234567 "C:\\Users\\A b\\codex\\bin\\codex.exe"',
    "102 639022234061234568 C:\\npm\\codex.exe --no-daemon",
    '103 639022234061234569 C:\\npm\\codex.exe -c model="gpt 6" resume 01a2',
    '104 639022234061234570 "\\\\?\\C:\\Users\\a\\.codex\\packages\\codex.exe" app-server --listen unix:// --managed-daemon',
    "105 639022234061234571 C:\\npm\\codex.exe -c features.plugins=false app-server",
    '106 639022234061234572 C:\\npm\\codex.exe queue --thread 01a2 --message "app-server"',
    '107 639022234061234573 C:\\npm\\codex.exe "look at the app-server"',
    "108 639022234061234574 C:\\npm\\codex.exe plugin marketplace upgrade isoplan",
    "",
  ].join("\r\n");
  expect(windows(list)).toEqual([101, 102, 103, 107]);
  expect(parseCodexProcesses(list).find(({ pid }) => pid === 104)).toEqual({ pid: 104, key: "104 639022234061234570", subcommand: "app-server" });
});

test("on a Mac, among every program of the person's", () => {
  const list = [
    "    1 Thu Dec 25 06:36:46 2026 /sbin/launchd",
    "  201 Thu Dec 25 06:36:46 2026 /opt/homebrew/bin/codex",
    "  202 Fri Dec  5 16:36:46 2026 codex --no-daemon",
    "  203 Thu Dec 25 06:36:47 2026 /Users/a/.codex/packages/codex app-server --listen unix:// --managed-daemon",
    "  204 Thu Dec 25 06:36:47 2026 node /opt/homebrew/bin/codexify",
    "  205 Thu Dec 25 06:36:47 2026 vim /Users/a/codex.md",
  ].join("\n");
  expect(windows(list)).toEqual([201, 202]);
  // The same number after a restart is another program.
  expect(parseCodexProcesses(list.replace("  201 Thu Dec 25 06:36:46", "  201 Thu Dec 25 09:36:46"))[0]!.key).not.toBe(parseCodexProcesses(list)[0]!.key);
});

test("when each started is told in ms, from what either system says", () => {
  const [onWindows] = parseCodexProcesses("101 639022234061234567 C:\\npm\\codex.exe");
  expect(new Date(startedAt(onWindows!)).toISOString()).toBe("2025-12-25T01:36:46.123Z");
  const [onMac] = parseCodexProcesses("  202 Fri Dec  5 16:36:46 2026 codex --no-daemon");
  expect(startedAt(onMac!)).toBe(new Date(2026, 11, 5, 16, 36, 46).getTime());
});

test("a system that can't be asked has none to tell of, and the command shows no window", async () => {
  expect(await codexProcesses({ run: async () => null })).toBeNull();
  expect(listCommand("darwin", 501)).toEqual(["ps", "-x", "-ww", "-U", "501", "-o", "pid=,lstart=,command="]);
  expect(listCommand("win32", -1)[0]).toBe("powershell.exe");
});

test("this computer's own list can be read", async () => {
  expect(await codexProcesses()).toBeInstanceOf(Array);
}, 20_000);
