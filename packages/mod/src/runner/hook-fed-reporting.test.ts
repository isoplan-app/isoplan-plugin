// Which sessions are reported, when from and until when, with the clock and the connections in hand.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { by, madeUpRepo, storeIn } from "../data-layer/agent-events/sessions-fixture.js";
import { watchHookFedSessions, type HookFedToReport } from "./hook-fed-reporting.js";
import type { Reporting } from "./reporting.js";

const T0 = Date.parse("2026-12-24T12:00:00Z");
let watching: Reporting | null = null;
beforeEach(() => void vi.useFakeTimers({ now: T0 }));
afterEach(async () => {
  await watching?.stop();
  watching = null;
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

async function watched(claudeDir?: string) {
  const store = await storeIn(madeUpRepo("/w/app"), { claudeDir });
  const connections = new Map<string, object>();
  const started: string[] = [];
  const ended: string[] = [];
  const reports: HookFedToReport[] = [];
  let failNext: Error | null = null;
  const logged: string[] = [];
  let gone: string | null = null;
  let mayBeOpen = false;
  const reporting = watchHookFedSessions({
    sessions: store.sessions,
    connection: (id) => connections.get(id) ?? null,
    config: async () => ({ agentGoneSeconds: 10, footerQuietSeconds: 30, footerSilentSeconds: 1.5, sameWindowSeconds: 3, windowEndSeconds: 5, streamSeconds: 1, idleMinutes: 30, failedCallSeconds: 45 }),
    async report(session) {
      reports.push(session);
      started.push(`${session.sessionId} in ${session.cwd}`);
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      const why = await session.closed;
      ended.push(why);
      return { why };
    },
    log: (text) => void logged.push(text),
    patterns: async () => [],
    gone: () => gone,
    mayBeOpen: () => mayBeOpen,
    isHeld: async () => false,
  });
  watching = reporting;
  store.sessions.onChange(reporting.rehook);
  await settle();
  const s = by("s1", "/w/app", { start: T0 - 1000 });
  return {
    ...store,
    reporting,
    started,
    ended,
    logged,
    s,
    fail: (err: Error) => void (failNext = err),
    gone: (why: string | null) => void (gone = why),
    mayBeOpen: (is: boolean) => void (mayBeOpen = is),
    connect: async (id = "s1") => (connections.set(id, {}), reporting.rehook(id), settle()),
    disconnect: async (id = "s1") => (connections.delete(id), reporting.rehook(id), settle()),
    take: async (...events: Parameters<typeof store.sessions.take>[0][]) => {
      for (const e of events) await store.sessions.take({ ...e, at: Date.now() });
      await settle();
    },
    footer: async () => (await store.sessions.footer("s1", { name: null, contextWindow: null, used: true, at: Date.now() }), settle()),
    pass: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000),
  };
}

test("a session is reported from its first prompt, at once, and not before", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.start());
  await w.footer();
  await w.pass(5);
  expect(w.started).toEqual([]);
  await w.take(w.s.prompt("Fix the cart"));
  expect(w.started).toEqual(["s1 in /w/app"]);
  expect(w.reporting.reporting()).toEqual(["s1"]);
  expect(w.reporting.sessions()).toEqual([{ session: "s1", cwd: "/w/app" }]);
});

test("a connection that comes back within ten seconds is the same report; one that doesn't ends it", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"));
  await w.disconnect();
  await w.pass(8);
  await w.connect();
  await w.pass(20);
  expect([w.started.length, w.ended]).toEqual([1, []]);

  await w.disconnect();
  await w.pass(9);
  expect(w.ended).toEqual([]);
  await w.pass(3);
  expect(w.ended).toEqual(["its agent's link to the runner closed"]);
  expect(w.reporting.reporting()).toEqual([]);
  // Resumed: from its connection on, with no new prompt.
  await w.connect();
  expect(w.started).toHaveLength(2);
});

test("footer reads that stop for thirty seconds end it though it is still connected, unless its hooks say it goes on", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"));
  await w.footer();
  await w.pass(25);
  await w.take(w.s.tool("Bash", { command: "ls" }), w.s.stop());
  await w.pass(25);
  expect(w.ended).toEqual([]);
  await w.pass(8);
  expect(w.ended).toEqual(["its agent stopped showing it, and nothing has come from it since"]);
  await w.pass(20);
  expect(w.started).toHaveLength(1);
  await w.take(w.s.prompt("And the total"));
  expect(w.started).toHaveLength(2);
});

test("one at work stays though another session is open in its window, until it is quiet for so long that it can't be", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Run every test"), w.s.tool("Bash", { command: "pnpm test" }));
  await w.footer();
  await w.pass(20 * 60);
  expect(w.ended).toEqual([]);
  // Its turn ends out of sight: it isn't there any more for all that can be told.
  await w.take(w.s.stop());
  await w.pass(33);
  expect(w.ended).toHaveLength(1);

  // A subagent at work counts as well, and a turn whose end is never told doesn't for ever.
  const kid = by("s1", "/w/app", { thread: "kid" });
  await w.take(w.s.prompt("And the total"), kid.event("SubagentStart", { agent_id: "kid", agent_type: "default" }), kid.tool("Bash", { command: "pnpm test" }), w.s.stop());
  await w.footer();
  await w.pass(20 * 60);
  expect(w.ended).toHaveLength(1);
  await w.pass(11 * 60);
  expect(w.ended).toHaveLength(2);

  // Nor does one that ended in a failed model call.
  await w.take(w.s.prompt("Again"), w.s.model({ input: 0, output: 0 }, { status: "failed", token_usage: null }));
  await w.footer();
  await w.pass(50);
  expect(w.ended).toHaveLength(3);
});

test("one whose window closed ends at once, with its connection or without; one at work there goes on until its turn ends", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"), w.s.stop());
  await w.footer();
  w.gone("its window was closed");
  // Who asks for it needn't wait for the next look.
  await w.reporting.settled();
  expect(w.ended).toEqual(["its window was closed"]);
  await w.pass(5);
  expect(w.started).toHaveLength(1);
  // Opened again: from the first time its footer is read, with no new prompt.
  w.gone(null);
  await w.footer();
  await w.pass(1);
  expect(w.started).toHaveLength(2);

  await w.take(w.s.prompt("Run every test"));
  w.gone("its window was closed");
  await w.pass(60);
  expect(w.ended).toHaveLength(1);
  await w.take(w.s.stop());
  await w.pass(1);
  expect(w.ended).toHaveLength(2);

  w.gone(null);
  await w.footer();
  await w.take(w.s.prompt("Again"));
  expect(w.started).toHaveLength(3);
  w.gone("its window was closed");
  await w.disconnect();
  await w.pass(1);
  expect(w.ended).toHaveLength(3);
});

test("one that isn't read goes on while a window may have it still, for half an hour; once it has ended it takes more than that to begin again", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"), w.s.stop());
  await w.footer();
  w.mayBeOpen(true);
  await w.pass(10 * 60);
  // Codex's background server went away, and is back.
  await w.disconnect();
  await w.pass(10 * 60);
  await w.connect();
  await w.footer();
  expect([w.started.length, w.ended]).toEqual([1, []]);

  await w.pass(29 * 60);
  expect(w.ended).toEqual([]);
  await w.pass(2 * 60);
  expect(w.ended).toEqual(["its agent stopped showing it, and nothing has come from it since"]);
  await w.footer();
  await w.pass(1);
  expect(w.started).toHaveLength(2);
  w.mayBeOpen(false);
  await w.pass(32);
  expect(w.ended).toHaveLength(2);
  // What was read in its place isn't read for a moment, so it might have a window again.
  w.mayBeOpen(true);
  await w.pass(5);
  expect(w.started).toHaveLength(2);
  await w.footer();
  await w.pass(1);
  expect(w.started).toHaveLength(3);

  await w.disconnect();
  await w.pass(31 * 60);
  expect(w.ended).toHaveLength(3);
});

test("a computer that slept says nothing of who was there: a session goes on as it wakes, and ends if it stays quiet", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"), w.s.stop());
  await w.footer();
  vi.setSystemTime(Date.now() + 8 * 3600_000);
  await w.pass(2);
  await w.footer();
  await w.pass(10);
  expect([w.started.length, w.ended]).toEqual([1, []]);

  await w.disconnect();
  vi.setSystemTime(Date.now() + 8 * 3600_000);
  await w.pass(5);
  expect(w.ended).toEqual([]);
  await w.connect();
  await w.footer();
  vi.setSystemTime(Date.now() + 8 * 3600_000);
  await w.pass(33);
  expect(w.ended).toHaveLength(1);
});

test("a session whose footer is never read, or hasn't been over this connection, isn't ended for that", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"));
  await w.pass(600);
  expect(w.ended).toEqual([]);
  await w.footer();
  await w.pass(1);
  await w.disconnect();
  await w.pass(2);
  await w.connect();
  await w.pass(600);
  expect(w.ended).toEqual([]);
});

test("a session that moves to another folder is reported again from there; a command run elsewhere moves nothing", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"), w.s.tool("Bash", { command: "ls" }, { cwd: "/w/other" }));
  await w.pass(3);
  expect(w.ended).toEqual([]);
  const there = by("s1", "/w/other");
  await w.take(there.prompt("Now this one"));
  await w.pass(1);
  expect(w.ended).toEqual(["it works in /w/other now, and is reported from there"]);
  expect(w.started).toEqual(["s1 in /w/app", "s1 in /w/other"]);
});

test("a report that fails is said, and tried again at the session's next event, not over and over", async () => {
  const w = await watched();
  await w.connect();
  w.fail(new Error("no git here"));
  await w.take(w.s.prompt("Fix the cart"));
  await w.pass(10);
  expect(w.started).toHaveLength(1);
  expect(w.logged).toEqual([expect.stringContaining("couldn't report session s1: Error: no git here")]);
  await w.take(w.s.tool("Bash", { command: "ls" }));
  expect(w.started).toHaveLength(2);
});

test("one closed from the menu stays closed until the session does something", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"));
  await w.reporting.end("s1", "closed from the menu");
  await w.pass(10);
  expect([w.started.length, w.ended]).toEqual([1, ["closed from the menu"]]);
  await w.take(w.s.prompt("And the total"));
  expect(w.started).toHaveLength(2);
});

test("a runner that starts again reports a session as soon as it connects, and none that doesn't", async () => {
  const w = await watched();
  await w.connect();
  await w.take(w.s.prompt("Fix the cart"));
  await w.reporting.stop();
  expect(w.ended).toEqual(["the runner stopped"]);

  const again = await watched(w.claudeDir);
  await again.pass(5);
  expect(again.started).toEqual([]);
  await again.connect();
  expect(again.started).toEqual(["s1 in /w/app"]);
});
