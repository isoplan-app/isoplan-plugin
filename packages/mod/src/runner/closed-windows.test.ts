// Which session's window closed, from the footers that are read and the windows that run.

import { beforeEach, expect, test } from "vitest";
import { createClosedWindows, type AgentWindow } from "./closed-windows.js";

const TIMES = { footerSilentSeconds: 1.5, windowEndSeconds: 5 };
let time = 0;
beforeEach(() => void (time = 1_000_000));

/** Sessions, each shown by the window of its name; `s1` may be one that another window shows. */
function computer(...open: string[]) {
  const pids = new Map<string, number>();
  let running: string[] | null = [];
  let listed = 0;
  let wait: Promise<void> | null = null;
  const window = (name: string): AgentWindow => ({ pid: pids.get(name)!, key: name });
  const windows = createClosedWindows({
    list: async () => {
      listed++;
      const now = running?.map(window) ?? null;
      await wait;
      return now;
    },
    isAlive: (pid) => !!running?.some((name) => pids.get(name) === pid),
    now: () => time,
  });
  const shows = new Map<string, string>();
  const c = {
    open(name: string, session = name) {
      pids.set(name, pids.size + 1);
      running!.push(name);
      shows.set(name, session);
    },
    close: (name: string) => void (running = running!.filter((n) => n !== name)),
    /** Its window shows something else, with no footer of a session's. */
    look: (name: string, session: string | null) => void (session ? shows.set(name, session) : shows.delete(name)),
    listed: () => listed,
    cantList: () => void (running = null),
    wait: (until: Promise<void> | null) => void (wait = until),
    /** Reads every footer on a screen each second, for as long as this. */
    async pass(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        for (const name of running ?? []) if (shows.has(name)) windows.read(shows.get(name)!, time, TIMES);
        for (let turn = 0; turn < 5; turn++) await null;
        time += 1000;
        closed();
      }
    },
    undecidedFor: () => windows.undecidedFor(TIMES),
  };
  const closed = () => ["s1", "s2", "s3"].filter((session) => windows.isClosed(session, TIMES));
  for (const name of open) c.open(name);
  return { ...c, closed };
}

test("the session whose window ended is closed once another's footer would have been read again, and no other is", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.open("s3");
  await c.pass(60);
  expect(c.closed()).toEqual([]);
  c.close("s2");
  expect(c.undecidedFor()).toBe(1500);
  await c.pass(1);
  expect(c.closed()).toEqual([]);
  await c.pass(1);
  expect([c.closed(), c.undecidedFor()]).toEqual([["s2"], 0]);
  await c.pass(60);
  expect(c.closed()).toEqual(["s2"]);
  // Looked at once for each session that came on a screen.
  expect(c.listed()).toBeLessThanOrEqual(3);
});

test("a session that is open and not on the screen isn't closed as another window is; it is with its own", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.look("s1", null);
  await c.pass(2);
  c.close("s2");
  await c.pass(10);
  expect(c.closed()).toEqual(["s2"]);
  c.close("s1");
  await c.pass(3);
  expect(c.closed()).toEqual(["s1", "s2"]);
});

test("one that two windows show is closed with the last of them", async () => {
  const c = computer("s1");
  await c.pass(3);
  c.open("w2", "s1");
  await c.pass(3);
  c.close("s1");
  await c.pass(10);
  expect(c.closed()).toEqual([]);
  c.close("w2");
  await c.pass(3);
  expect(c.closed()).toEqual(["s1"]);
});

test("opened again in another window it isn't closed any more, and is again with that one", async () => {
  const c = computer("s1");
  await c.pass(3);
  c.close("s1");
  await c.pass(3);
  expect(c.closed()).toEqual(["s1"]);
  c.open("w2", "s1");
  await c.pass(1);
  expect(c.closed()).toEqual([]);
  await c.pass(6);
  c.close("w2");
  await c.pass(3);
  expect(c.closed()).toEqual(["s1"]);
});

test("all of the windows closed at once: every session is", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.look("s2", null);
  await c.pass(20);
  c.close("s1");
  c.close("s2");
  await c.pass(3);
  expect(c.closed()).toEqual(["s1", "s2"]);
});

test("a footer read late while another window closes is waited for, not taken for the closed one", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.close("s2");
  // The computer is busy: neither is read for a while.
  c.look("s1", null);
  await c.pass(3);
  expect(c.closed()).toEqual([]);
  expect(c.undecidedFor()).toBeGreaterThan(0);
  c.look("s1", "s1");
  await c.pass(2);
  expect(c.closed()).toEqual(["s2"]);
});

test("where the system won't say which windows run, or one closed before it did, nothing is known", async () => {
  const c = computer("s1");
  c.cantList();
  c.look("s1", "s1");
  await c.pass(3);
  expect(c.closed()).toEqual([]);

  let listed = () => {};
  const slow = computer("s2");
  slow.wait(new Promise((resolve) => (listed = resolve)));
  await slow.pass(1);
  slow.close("s2");
  await slow.pass(1);
  listed();
  await slow.pass(4);
  // It was in the list, and is seen to have ended since.
  expect(slow.closed()).toEqual(["s2"]);
});
