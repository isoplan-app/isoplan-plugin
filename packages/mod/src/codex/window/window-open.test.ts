// An idle agent is started only in a window that is open: what tells so where Codex reads no footer of
// Isoplan's.

import { expect, test } from "vitest";
import { createThreads, type Thread } from "../thread/thread.js";
import type { CodexProcess } from "./codex-processes.js";
import { keptForSeconds } from "./kept-for.js";
import { createWindowOpen } from "./window-open.js";

const SERVER: CodexProcess = { pid: 9, key: "9 a", subcommand: "app-server" };
const window = (pid: number, at = "a"): CodexProcess => ({ pid, key: `${pid} ${at}`, subcommand: "" });

/** A session whose person typed in it while `running` ran. `after`: what happens in each minute that is waited; without it, Codex lets the session go in the first. */
async function session(running: CodexProcess[], { parent = SERVER.pid, after = [] as (() => void)[] } = {}) {
  const now = { running: running as CodexProcess[] | null, looked: 0, waited: 0 };
  const windows = createWindowOpen({
    parent,
    list: async () => (now.looked++, now.running),
    keptForMs: async () => 70_000,
    sleep: async (ms) => {
      now.waited += ms;
      const next = after.shift();
      if (!next) return new Promise(() => {});
      next();
    },
    now: () => 1000 + now.waited,
  });
  const thread: Thread = createThreads().of("s1");
  windows.typedIn(thread);
  // Null for what is never answered, as for what can't be told: both start nothing.
  const openAt = () => Promise.race([windows.openAt(thread), new Promise<null>((resolve) => setTimeout(() => resolve(null), 50))]);
  return { now, windows, thread, openAt };
}

test("in a session of the background server, while every window there was as the person typed runs", async () => {
  const s = await session([SERVER, window(1), window(2)]);
  expect(await s.openAt()).toBe(1000);
  // One opened since says nothing about theirs.
  s.now.running = [SERVER, window(1), window(2), window(3)];
  expect(await s.openAt()).toBe(1000);
  // Its number, given to another.
  s.now.running = [SERVER, window(1, "later"), window(2)];
  expect(await s.openAt()).toBeNull();
  // Typed in again, in the window that is left.
  s.windows.typedIn(s.thread);
  expect(await s.openAt()).toBe(s.now.waited + 1000);
});

test("where another window closed, once Codex would have let the session go", async () => {
  const s = await session([SERVER, window(1), window(2), window(3)], { after: [() => (s.now.running = [SERVER, window(2)]), () => {}] });
  s.now.running = [SERVER, window(2), window(3)];
  // One closed in the first minute, so that has to pass again.
  expect(await s.openAt()).toBe(141_000);
  expect(await s.openAt()).toBe(141_000);
  const last = await session([SERVER, window(1)], { after: [() => {}] });
  last.now.running = [SERVER];
  expect(await last.openAt()).toBeNull();
});

test("in a window that holds its own session, as long as this process runs", async () => {
  const s = await session([window(1), window(2)], { parent: 1 });
  expect(await s.openAt()).toBe(1000);
  s.now.running = [];
  expect(await s.openAt()).toBe(1000);
  expect(s.now.looked).toBe(1);
});

test("not where it can't be told: nothing was typed, the system wouldn't say, or the footer is Isoplan's, which says so itself", async () => {
  const s = await session([SERVER, window(1)]);
  s.now.running = null;
  expect(await s.openAt()).toBeNull();
  expect(s.now.waited).toBe(0);
  expect(await s.windows.openAt(createThreads().of("s2"))).toBeNull();
  const shown = await session([SERVER, window(1)]);
  shown.thread.readAt = 1;
  expect(await shown.openAt()).toBeNull();
  expect(shown.now.looked).toBe(1);
});

test("how long Codex keeps a session is a minute, or what the person set", () => {
  expect(keptForSeconds('model = "x"\n')).toBe(60);
  expect(keptForSeconds("model = 1\nthread_unload_delay_secs = 1_800 # half an hour\n[tui]\n")).toBe(1800);
  expect(keptForSeconds("[profiles.a]\nthread_unload_delay_secs = 5\n")).toBe(60);
});
