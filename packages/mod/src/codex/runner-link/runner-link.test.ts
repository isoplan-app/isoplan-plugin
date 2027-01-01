// What a Codex session's server says to Isoplan's app, over a real pipe: that nothing the agent did is
// lost while the app is away, that what the app says back reaches the agent, and that an app from before
// Codex sessions is told nothing.

import { afterEach, expect, test, vi } from "vitest";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { createThreads, type Thread, type Threads } from "../thread/thread.js";
import { readSnapshot, SNAPSHOT_KEY } from "../thread/snapshot.js";
import { aboutSession, waitingNotes } from "./about-session.js";
import { appHere, oldApp } from "./app-fixture.js";
import { createAskApp } from "./ask-app.js";
import { createEvents } from "./events.js";
import { createFooterReads } from "./footer-reads.js";
import { createLink } from "./link.js";
import { createFindApp } from "./takes-codex.js";

vi.setConfig({ testTimeout: 20000 });

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

/** The parts of one server that talk to the app. */
function server(claudeDir: string, o: { startApp?: () => Promise<string | null>; hasOffice?: () => boolean; isOlderInClaudeCode?: () => boolean; answerMs?: number } = {}) {
  const findApp = createFindApp(claudeDir);
  const askApp = createAskApp(async () => {
    const app = await findApp();
    return app === "too-old" ? null : app;
  });
  const threads: Threads = createThreads();
  const link = createLink({
    claudeDir,
    plugin: { root: "/plugin", version: "1.0.0" },
    findApp,
    isOlderInClaudeCode: async () => o.isOlderInClaudeCode?.() ?? false,
    hasOffice: async () => o.hasOffice?.() ?? true,
    retryMs: async () => 50,
    remindLater: async () => ({ minutes: [15], tomorrowHour: 9 }),
    startApp: o.startApp ?? (async () => null),
    onLine: () => {},
    say: () => {},
  });
  const events = createEvents({ askApp, connected: link.connected, parts: PARTS, answerMs: o.answerMs ?? 5000, retryMs: 50, log: () => {} });
  closing.push(link.stop, events.stop);
  return { threads, link, events, askApp };
}

/** What the agent is told of a text that goes in parts. */
const PARTS = { goesOn: "(goes on)", rest: "(the rest)" };

const lead = (threads: Threads): Thread => Object.assign(threads.of("t1"), { folder: "/repo" });

let at = 0;
const event = (name: "PostToolUse" | "Stop" | "UserPromptSubmit" | "PreToolUse", data: object = {}, thread = "t1") => ({ source: "codex", session: "t1", thread, event: name, at: ++at, data: { cwd: "/repo", ...data } }) as unknown as AgentEvent;

test("a session says hello as Codex's, and the app's lines are kept with it", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const s = server(app.claudeDir);
  const thread = lead(s.threads);
  s.link.connect(thread);
  expect(await s.link.connected(thread, 5000)).toBe(true);
  expect(app.server!.hooked("t1")).toMatchObject({ source: "codex", cwd: "/repo", messages: false, rejections: true, multiplayer: true, agreesOnConflicts: true, version: "1.0.0" });
  expect(thread.settingsKey).toMatch(/\w{16,}/);
  expect(thread.shown).toMatchObject({ app: "up", isConnected: true });
  app.server!.hooked("t1")!.send({ type: "handovers-waiting", server: "https://a", waiting: [{ id: "h1", by: "Sam", title: "Fix login" }] } as never);
  await expect.poll(() => thread.shown.waiting?.get("https://a")).toMatchObject([{ id: "h1", server: "https://a" }]);
});

test("what happened while the app was away is told to the next one, in order, and an answer that came late goes with the next hook", async () => {
  const app = appHere();
  const s = server(app.claudeDir);
  const thread = lead(s.threads);
  s.link.connect(thread);
  // No hook waits for an app that isn't there: after the first, none waits at all.
  await s.events.tell(thread, event("PreToolUse", { tool_use_id: "1" }));
  const began = Date.now();
  expect(await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }))).toEqual({});
  expect(await s.events.tell(thread, event("Stop", { stop_hook_active: false }))).toEqual({});
  expect(Date.now() - began).toBeLessThan(2000);

  app.answer = (e) => (e.event === "PostToolUse" ? { context: "Sam changed this too." } : e.event === "Stop" ? { hold: "wait" } : {});
  await app.start();
  closing.push(app.stop);
  await expect.poll(() => app.events.map((e) => e.event), { timeout: 10000 }).toEqual(["PreToolUse", "PostToolUse", "Stop"]);
  // Its turn is over: the app isn't asked to hold it.
  expect(app.events[2]!.data).toMatchObject({ stop_hook_active: true });
  await expect.poll(() => thread.owed).toEqual(["Sam changed this too."]);
  app.answer = () => ({});
  expect(await s.events.tell(thread, event("UserPromptSubmit", { prompt: "go on" }))).toEqual({ context: "Sam changed this too." });
  expect(thread.owed).toEqual([]);
});

test("what is owed to the agent goes in no more than Codex keeps whole: the rest goes with the next hooks, and more with a prompt than with a tool", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const s = server(app.claudeDir);
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.link.connected(thread, 5000);
  const brief = Array.from({ length: 800 }, (_, i) => `line ${i} of the brief`).join("\n");
  const note = "Sam changed this too.";
  thread.owed.push(brief, "Settings are open in the menu.");
  app.answer = (e) => (e.event === "PostToolUse" ? { context: note } : {});
  const first = (await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }))).context!;
  expect(Buffer.byteLength(first)).toBeLessThanOrEqual(9000);
  expect(first).toMatch(/^line 0 [^]*\n\n\(goes on\)$/);
  app.answer = () => ({});
  const second = (await s.events.tell(thread, event("UserPromptSubmit", { prompt: "go on" }))).context!;
  expect(second).toMatch(/^\(the rest\)\n\nline /);
  expect(second.endsWith(`line 799 of the brief\n\nSettings are open in the menu.\n\n${note}`)).toBe(true);
  expect(`${first}\n${second}`.split("\n").filter((l) => l.startsWith("line ")).join("\n")).toBe(brief);
  expect(thread.owed).toEqual([]);
  expect(await s.events.tell(thread, event("PostToolUse", { tool_use_id: "2" }))).toEqual({});
});

test("an app that starts again is given the session back, and loses no edit", async () => {
  const app = appHere();
  await app.start();
  closing.push(() => app.stop());
  const s = server(app.claudeDir);
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }));
  await app.stop();
  await app.start();
  await s.events.tell(thread, event("PostToolUse", { tool_use_id: "2" }));
  await expect.poll(() => app.events.map((e) => (e.data as { tool_use_id?: string }).tool_use_id)).toEqual(["1", "2"]);
});

test("a new version's app is told of a prompt at once, though the one from before is still ending and has the session's link", async () => {
  const before = appHere();
  await before.start();
  closing.push(before.stop);
  const s = server(before.claudeDir);
  const thread = lead(s.threads);
  s.link.connect(thread);
  expect(await s.link.connected(thread, 5000)).toBe(true);
  const next = appHere(before.claudeDir);
  await next.start();
  closing.push(next.stop);
  // Codex ends this server for the new version's within a second or two, and with it what it has told nobody.
  await s.events.tell(thread, event("UserPromptSubmit", { prompt: "fix the login" }));
  expect(next.events.map((e) => e.event)).toEqual(["UserPromptSubmit"]);
  expect(before.server!.hooked("t1")).toBeNull();
  expect(thread.shown.app).toBe("up");
});

test("the app starting is waited for by the first hook, so a session that has just opened is told of from its first prompt", async () => {
  const app = appHere();
  const s = server(app.claudeDir, { startApp: async () => (app.server ?? (await app.start()), null) });
  closing.push(app.stop);
  const thread = lead(s.threads);
  s.link.connect(thread);
  app.answer = () => ({ context: "A conflict." });
  expect(await s.events.tell(thread, event("UserPromptSubmit", { prompt: "hello" }))).toEqual({ context: "A conflict." });
});

test("a subagent's hooks go under its lead's session, and never take it from its lead", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const leads = server(app.claudeDir);
  const own = server(app.claudeDir);
  const agent = own.threads.of("t2");
  agent.session = "t1";
  agent.folder = "/repo";
  own.link.connect(agent);
  // It is there before its lead's session is.
  const told = own.events.tell(agent, event("PostToolUse", { tool_use_id: "9" }, "t2"));
  leads.link.connect(lead(leads.threads));
  app.answer = () => ({ context: "For the subagent." });
  expect(await told).toEqual({ context: "For the subagent." });
  expect(app.events).toMatchObject([{ session: "t1", thread: "t2" }]);
  expect(app.server!.all().map((h) => h.session)).toEqual(["t1"]);
});

test("a hook goes back in time however long the app takes, and what the app then says isn't lost", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const s = server(app.claudeDir, { answerMs: 300 });
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.link.connected(thread, 5000);
  app.answer = () => new Promise((resolve) => setTimeout(() => resolve({ context: "Late." }), 450));
  const began = Date.now();
  expect(await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }))).toEqual({});
  expect(Date.now() - began).toBeLessThan(445);
  await expect.poll(() => thread.owed).toEqual(["Late."]);
});

test("an app from before Codex sessions is asked if it knows them, and told nothing: no hello, no event", async () => {
  const old = await oldApp();
  closing.push(old.stop);
  let isClaudeCodes = false;
  const s = server(old.claudeDir, { isOlderInClaudeCode: () => isClaudeCodes });
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }));
  await expect.poll(() => thread.shown.app).toBe("too-old");
  await expect.poll(() => old.got.length).toBeGreaterThan(2);
  expect(new Set(old.got.map((m) => m.type))).toEqual(new Set(["agent-session"]));
  isClaudeCodes = true;
  await expect.poll(() => thread.shown.app).toBe("too-old-in-claude-code");
});

test("with no office on this computer nothing is started, and it goes on once there is one", async () => {
  const app = appHere();
  const startApp = vi.fn(async () => (app.server ?? (await app.start()), null));
  closing.push(app.stop);
  let hasOffice = false;
  const s = server(app.claudeDir, { startApp, hasOffice: () => hasOffice });
  const thread = lead(s.threads);
  s.link.connect(thread);
  await expect.poll(() => thread.shown.isConnected).toBe(false);
  const began = Date.now();
  await s.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }));
  expect(Date.now() - began).toBeLessThan(1000);
  expect(startApp).not.toHaveBeenCalled();
  hasOffice = true;
  await expect.poll(() => thread.shown.app).toBe("up");
  await expect.poll(() => app.events.length).toBe(1);
});

test("the app hears of a footer read when it says something new, and otherwise only now and then; of a subagent's, that its lead's session is on a screen, and nothing else", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const s = server(app.claudeDir);
  let now = 1000;
  const footerRead = createFooterReads({ askApp: s.askApp, everyMs: 3000, parent: 4711, now: () => now });
  const read = (id: string, thread: object) => footerRead(s.threads.read(readSnapshot({ [SNAPSHOT_KEY]: { thread: { id, workspace: { cwd: "/repo" }, ...thread } } })!, now));
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.link.connected(thread, 5000);
  await read("t1", { name: "1", agent: { state: "ready" } });
  now += 1000;
  await read("t1", { name: "1", agent: { state: "ready" } });
  // A number typed for Isoplan is no name for the work.
  expect(app.footers).toMatchObject([{ session: "t1", name: null, ready: true, used: false, parent: 4711 }]);
  expect(app.footers[0]).not.toHaveProperty("promptAt");
  await read("t1", { name: "Fix the login", agent: { state: "working" }, usage: { total: {}, context: { context_window_size: 200000 } } });
  expect(app.footers.at(-1)).toMatchObject({ name: "Fix the login", ready: false, used: true, contextWindow: 200000 });
  now += 3000;
  await read("t1", { name: "Fix the login", agent: { state: "working" }, usage: { total: {}, context: { context_window_size: 200000 } } });
  expect(app.footers).toHaveLength(3);
  s.threads.of("t2").session = "t1";
  await read("t2", { name: "Helper", agent: { state: "ready" }, usage: { context: { context_window_size: 100 } } });
  expect(app.footers).toHaveLength(4);
  expect(app.footers.at(-1)).toMatchObject({ session: "t1", name: null, contextWindow: null, used: true, parent: 4711, at: now });
  expect(app.footers.at(-1)).not.toHaveProperty("ready");
  // A prompt Isoplan used is told at the next read, as the app hears of it in no other way.
  thread.promptAt = now;
  await read("t1", { name: "Fix the login", agent: { state: "working" }, usage: { total: {}, context: { context_window_size: 200000 } } });
  expect(app.footers.at(-1)).toMatchObject({ promptAt: now });
});

test("a session another window has is left to it, and asked back for as soon as that window has gone", async () => {
  const app = appHere();
  await app.start();
  closing.push(app.stop);
  const first = server(app.claudeDir);
  const thread = lead(first.threads);
  first.link.connect(thread);
  await first.link.connected(thread, 5000);
  const second = server(app.claudeDir);
  // A later window keeps the session (pipe/server.ts keeps).
  await new Promise((resolve) => setTimeout(resolve, 5));
  second.link.connect(lead(second.threads));
  await expect.poll(() => thread.shown.app).toBe("elsewhere");
  // While the other has it, this one's hooks still count, and don't take it back.
  await first.events.tell(thread, event("PostToolUse", { tool_use_id: "1" }));
  expect(app.events).toHaveLength(1);
  expect(thread.shown.app).toBe("elsewhere");
  second.link.stop();
  app.server!.hooked("t1")!.send({ type: "superseded", reason: "window" });
  await expect.poll(() => app.server!.hooked("t1")).toBeNull();
  app.answer = () => ({ context: "Yours again." });
  expect(await first.events.tell(thread, event("PostToolUse", { tool_use_id: "2" }))).toEqual({ context: "Yours again." });
  expect(thread.shown.app).toBe("up");
});

test("the tools are told what the app knows of the session, and the notes that wait for the agent that asks", async () => {
  const app = appHere();
  const s = server(app.claudeDir);
  expect(await aboutSession(s.askApp, "t1")).toBeNull();
  await app.start();
  closing.push(app.stop);
  expect(await aboutSession(s.askApp, "t1")).toBeNull();
  const thread = lead(s.threads);
  s.link.connect(thread);
  await s.link.connected(thread, 5000);
  expect(await aboutSession(s.askApp, "t1")).toMatchObject({ folder: "/repo" });
  expect(await waitingNotes(s.askApp, "t1", "t2")).toBeNull();
  app.notes.set("t2", "Sam changed login.ts.");
  expect(await waitingNotes(s.askApp, "t1", "t2")).toBe("Sam changed login.ts.");
});
