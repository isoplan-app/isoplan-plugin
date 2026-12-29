// Which session's window closed, from the footers that are read and the windows that run.

import { beforeEach, expect, test } from "vitest";
import { createClosedWindows, type AgentWindow } from "./closed-windows.js";

const TIMES = { footerSilentSeconds: 1.5, windowEndSeconds: 5 };
let time = 0;
beforeEach(() => void (time = 1_000_000));

/** The number of Codex's background server. */
const SERVER = 1000;

/** Sessions, each shown by the window of its name; `s1` may be one that another window shows. */
function computer(...open: string[]) {
  const pids = new Map<string, number>();
  let running: string[] | null = [];
  let listed = 0;
  let wait: Promise<void> | null = null;
  let look: Promise<void> | null = null;
  const window = (name: string): AgentWindow => ({ pid: pids.get(name)!, key: name });
  const windows = createClosedWindows({
    list: async () => {
      listed++;
      await look;
      const now = running?.map(window) ?? null;
      await wait;
      return now;
    },
    isAlive: (pid) => (pid === SERVER ? isServerUp : !!running?.some((name) => pids.get(name) === pid)),
    now: () => time,
  });
  const shows = new Map<string, string>();
  const unused = new Set<string>();
  const parents = new Map<string, number>();
  let isServerUp = true;
  const c = {
    /** `isUnused`: nothing has been asked of the session yet. */
    open(name: string, session = name, isUnused = false) {
      if (isUnused) unused.add(session);
      pids.set(name, pids.size + 1);
      running!.push(name);
      shows.set(name, session);
    },
    close: (name: string) => void (running = running!.filter((n) => n !== name)),
    /** Its window shows something else, with no footer of a session's. */
    look(name: string, session: string | null, isUnused = false) {
      if (isUnused) unused.add(session!);
      session ? shows.set(name, session) : shows.delete(name);
    },
    /** What started the session's part of Isoplan says who that was: the window itself, or the server it shares. */
    keeps: (name: string, by: "itself" | "the server") => void parents.set(name, by === "itself" ? pids.get(name)! : SERVER),
    endServer: () => void (isServerUp = false),
    ask: (session: string) => void unused.delete(session),
    listed: () => listed,
    cantList: () => void (running = null),
    /** The system looks at once and answers late, or looks late. */
    wait: (until: Promise<void> | null) => void (wait = until),
    waitToLook: (until: Promise<void> | null) => void (look = until),
    /** Reads every footer on a screen each second, for as long as this. */
    async pass(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        for (const name of running ?? []) if (shows.has(name)) windows.read(shows.get(name)!, time, TIMES, { isUsed: !unused.has(shows.get(name)!), parent: parents.get(name) });
        for (let turn = 0; turn < 8; turn++) await null;
        time += 1000;
        closed();
      }
    },
    undecidedFor: () => windows.undecidedFor(TIMES),
    mayBeOpen: () => ["s1", "s2", "s3"].filter((session) => windows.mayBeOpen(session, TIMES)),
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

test("a session with a side chat beside it, of which nothing was asked yet, may be open for as long as its window runs", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  // Isoplan can't tell a side chat from a new session until its first prompt.
  c.look("s1", "side", true);
  await c.pass(60);
  expect([c.mayBeOpen(), c.closed()]).toEqual([["s1", "s2"], []]);
  // Another window opens and closes meanwhile, and is no reason to think otherwise at any moment.
  c.open("s3", "s3", true);
  for (let i = 0; i < 5; i++) {
    await c.pass(1);
    expect(c.mayBeOpen()).toContain("s1");
  }
  c.close("s3");
  for (let i = 0; i < 8; i++) {
    await c.pass(1);
    expect(c.mayBeOpen()).toContain("s1");
  }
  expect(c.closed()).toEqual(["s3"]);
  c.close("s1");
  await c.pass(3);
  expect(c.mayBeOpen()).toEqual(["s2"]);
});

test("a session that makes way for a side chat isn't taken for that of an unknown window that closes just after", async () => {
  const c = computer("s1");
  c.open("other");
  c.look("other", null);
  await c.pass(3);
  c.look("s1", "side", true);
  await c.pass(2);
  c.close("other");
  await c.pass(10);
  expect([c.closed(), c.mayBeOpen()]).toEqual([[], ["s1"]]);
});

test("a session whose window went on to one that is in use isn't open, nor is one whose window closed unseen", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.look("s1", "s3", true);
  await c.pass(10);
  expect(c.mayBeOpen()).toContain("s1");
  c.ask("s3");
  await c.pass(1);
  expect(c.mayBeOpen()).toEqual(["s2", "s3"]);

  const d = computer("s1", "s2");
  await d.pass(3);
  d.look("s1", null);
  await d.pass(20);
  expect(d.mayBeOpen()).toEqual(["s1", "s2"]);
  // Which of the two ended isn't known from its footer, but the other's is read still.
  d.close("s1");
  await d.pass(3);
  expect(d.mayBeOpen()).toEqual(["s2"]);
});

test("while no footer can be read, as Codex's server is away, each session whose window runs may be open", async () => {
  const c = computer("s1", "s2");
  await c.pass(3);
  c.look("s1", null);
  c.look("s2", null);
  await c.pass(60);
  expect(c.mayBeOpen()).toEqual(["s1", "s2"]);
  // A third window starts that server again, and work begins in it before the other two are back.
  c.open("s3");
  for (let i = 0; i < 5; i++) {
    await c.pass(1);
    expect(c.mayBeOpen()).toEqual(expect.arrayContaining(["s1", "s2"]));
  }
  c.look("s1", "s1");
  c.look("s2", "s2");
  await c.pass(10);
  expect([c.mayBeOpen(), c.closed()]).toEqual([["s1", "s2", "s3"], []]);
});

test("a window that closes while no footer is read at all isn't taken for that of the one read last", async () => {
  const c = computer("s1", "s2");
  // The person's own Codex elsewhere, whose footer isn't Isoplan's.
  c.open("other");
  c.look("other", null);
  await c.pass(3);
  // Codex's server is away, and its person closes one of the two that wait for it.
  c.look("s1", null);
  c.look("s2", null);
  await c.pass(1);
  c.close("s1");
  await c.pass(20);
  expect([c.closed(), c.mayBeOpen(), c.undecidedFor()]).toEqual([[], ["s1", "s2"], 0]);
  // A window opened now starts that server again, and is read before the one that waited is.
  c.open("s3");
  await c.pass(4);
  expect(c.closed()).toEqual([]);
  c.look("s2", "s2");
  await c.pass(1);
  expect(c.closed()).toEqual(["s1"]);

  // Both close: there is no choice to make.
  const both = computer("s1", "s2");
  both.open("other");
  both.look("other", null);
  await both.pass(3);
  both.close("s1");
  both.close("s2");
  await both.pass(7);
  expect(both.closed()).toEqual(["s1", "s2"]);
});

test("a session whose server went away is no window's that closed; one that has its own window is closed with that alone", async () => {
  const c = computer("s1");
  c.keeps("s1", "the server");
  c.open("other");
  c.look("other", null);
  await c.pass(3);
  c.endServer();
  c.look("s1", null);
  await c.pass(2);
  c.close("other");
  await c.pass(10);
  expect([c.closed(), c.mayBeOpen()]).toEqual([[], ["s1"]]);

  const own = computer("s1", "s2");
  own.keeps("s1", "itself");
  own.keeps("s2", "itself");
  own.open("other");
  own.look("other", null);
  await own.pass(3);
  // A program that a debugger holds, or a computer that is out of breath, answers nothing.
  own.look("s1", null);
  own.close("other");
  await own.pass(10);
  expect([own.closed(), own.mayBeOpen()]).toEqual([[], ["s1", "s2"]]);
  own.close("s1");
  await own.pass(3);
  expect([own.closed(), own.mayBeOpen()]).toEqual([["s1"], ["s2"]]);
});

test("one whose window may not have been among those the system named isn't said to be open", async () => {
  const c = computer("s1");
  await c.pass(3);
  let listed = () => {};
  c.waitToLook(new Promise((resolve) => (listed = resolve)));
  c.open("s2");
  await c.pass(1);
  c.close("s2");
  await c.pass(2);
  listed();
  await c.pass(40);
  expect(c.mayBeOpen()).toEqual(["s1"]);

  const blind = computer("s1");
  blind.cantList();
  await blind.pass(3);
  expect(blind.mayBeOpen()).toEqual([]);
});
