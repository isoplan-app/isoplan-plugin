// A Codex session through all of the runner's own parts: its hooks' events on a real pipe, a real
// report of it to a stand-in office, and the office's note back to the agent whose edit it is about.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { PROMPT_CONTEXT_MAX_BYTES, TOOL_CONTEXT_MAX_BYTES } from "../codex/hook-tool/context-limit.js";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import { createAgentSessions } from "../data-layer/agent-events/sessions.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { defaults, modDir } from "../data-layer/fixture.js";
import { computerWithRepo, standInOffice } from "../data-layer/hook-fed-fixture.js";
import { nodeIo } from "../data-layer/io.js";
import { CONFLICT_PROMPT } from "../hooks/conflict-notice.js";
import { openPipe, readPipeInfo, writeLine } from "../pipe/pipe.js";
import { createPipeServer, type PipeServer } from "../pipe/server.js";
import { CONFLICT_CHECK_PROMPT, createAgentSessionsHere, type AgentSessionsHereOptions } from "./agent-sessions.js";
import { createPairLinks } from "./pair-links.js";

vi.setConfig({ testTimeout: 30000 });

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

/** The parts of a runner that Codex's sessions go through, on this computer's files; made again, a runner that started again. */
async function runner(claudeDir: string, over: Partial<AgentSessionsHereOptions> = {}) {
  const log: string[] = [];
  const queued: string[] = [];
  const read: object[] = [];
  const sessions = createAgentSessions("codex", { ...nodeIo(), claudeDir, windows: process.platform === "win32", log: (t) => void log.push(t) }, () => defaults);
  await sessions.load();
  let pipe: PipeServer | null = null;
  const codex = createAgentSessionsHere({
    source: "codex",
    sessions,
    claudeDir,
    appDir: modDir,
    config: async () => defaults,
    hooked: (session) => pipe?.hooked(session) ?? null,
    officeTakes: () => true,
    isOfficeAway: () => false,
    isOfficeUnpaired: () => false,
    onPaired: () => {},
    windows: async () => null,
    queue: async (_session, line) => (queued.push(line), true),
    noteMaxBytes: { tool: TOOL_CONTEXT_MAX_BYTES, prompt: PROMPT_CONTEXT_MAX_BYTES },
    replyRead: async (reply) => void read.push(reply),
    shared: undefined,
    pairLinks: createPairLinks(),
    titled: () => {},
    patterns: async () => [],
    log: (t) => void log.push(t),
    ...over,
  });
  pipe = await createPipeServer({ claudeDir, onChange: (session) => void codex.rehooked(session), ask: async () => ({ text: "" }), log: (t) => void log.push(t), agentEvent: codex.event, agentFooter: codex.footer, agentWindow: codex.windowOpen, agentNotes: ({ session, thread }) => codex.notesFor(session, thread) });
  const server = pipe;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await codex.reporting.stop();
    await server.close();
  };
  closing.push(stop);
  const info = (await readPipeInfo(claudeDir))!;
  /** One message on a connection of its own, and what came back on it. */
  const say = async (message: object): Promise<Record<string, unknown>[]> => {
    const got: Record<string, unknown>[] = [];
    const socket = (await openPipe(info, (line) => void got.push(line as Record<string, unknown>)))!;
    const closed = new Promise((resolve) => socket.on("close", resolve));
    writeLine(socket, { v: 1, token: info.token, ...message });
    await closed;
    return got;
  };
  return {
    codex,
    sessions,
    queued,
    read,
    log,
    stop,
    /** The session's own connection, and the lines that came down it. */
    async connect(session: string, cwd: string) {
      const lines: Record<string, unknown>[] = [];
      const socket = (await openPipe(info, (line) => void lines.push(line as Record<string, unknown>)))!;
      writeLine(socket, { v: 1, token: info.token, type: "hello", session, source: "codex", cwd, since: 1, messages: false, root: "/plugin", version: "1.0.0" });
      await expect.poll(() => server.hooked(session)).not.toBeNull();
      return { lines, close: () => void socket.destroy() };
    },
    event: async (event: AgentEvent) => (await say({ type: "agent-event", ...event }))[0],
    say,
  };
}

test("a conflict note reaches the subagent that made the edit, once, through a runner that starts again before it is told; its lead never has it", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const start = Date.now() - 60_000;
  const lead = by("s1", repo, { start });
  const sub = by("s1", repo, { thread: "t2", start: start + 10_000 });

  const r = await runner(claudeDir);
  await r.connect("s1", repo);
  for (const e of [lead.start(), lead.prompt("Fix the cart"), sub.patch("cart.ts")]) expect(await r.event(e)).toEqual({ type: "agent-answer" });
  const edits = () => o.connections.flat().flatMap((m) => (m.type === "changes" ? ((m as { upsert?: { edits?: { agent: string; key: string }[] } }).upsert?.edits ?? []) : []));
  await expect.poll(edits, { timeout: 15000 }).toMatchObject([{ agent: "codex:t2", name: "cart.ts" }]);

  o.say({ type: "conflict", v: 1, agent: "codex:t2", file: "cart.ts", key: edits()[0]!.key, text: "Possible conflict: {file} was also edited 1m ago by Kim" });
  // One for an agent that isn't this session's goes nowhere.
  o.say({ type: "conflict", v: 1, agent: "codex:someone-else", file: "cart.ts", text: "Not for this session" });
  await expect.poll(() => r.sessions.notes("s1").waiting.length, { timeout: 10000 }).toBe(1);
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });
  await r.stop();

  const again = await runner(claudeDir);
  // Until the session says hello again its events aren't taken, and its MCP server is told so.
  expect(await again.event(sub.done())).toEqual({ type: "agent-answer", unregistered: true });
  await again.connect("s1", repo);
  expect(await again.event(lead.done())).toEqual({ type: "agent-answer" });
  const told = (await again.event(sub.done()))!.context as string;
  expect(told).toMatch(/^Possible conflict: .*cart\.ts was also edited 1m ago by Kim\n\n/);
  // Isoplan's tool runs git, which the agent's own shell may not be let to.
  expect(told).toContain("check_conflict");
  expect(told).not.toMatch(/`git /);
  expect(await again.event(sub.done())).toEqual({ type: "agent-answer" });
  expect(again.queued).toEqual([]);
});

test("a conflict is reported the same way from every coding agent: what its report holds is worded once", () => {
  const report = (file: string) => {
    const text = fs.readFileSync(path.join(modDir, file), "utf8");
    return text.slice(text.indexOf("  - title:"));
  };
  expect(report(CONFLICT_CHECK_PROMPT)).toBe(report(CONFLICT_PROMPT));
  expect(report(CONFLICT_PROMPT)).toContain("severity");
});

test("an idle session's agent is started with one plain sentence that names the file and nothing else", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const lead = by("s1", repo, { start: Date.now() - 5_000 });
  const r = await runner(claudeDir);
  await r.connect("s1", repo);
  for (const e of [lead.prompt("Fix the cart"), lead.patch("src/cart.ts"), lead.stop()]) await r.event(e);
  const facts = () => JSON.stringify(o.connections.flat());
  await expect.poll(facts, { timeout: 15000 }).toContain("cart.ts");
  o.say({ type: "conflict", v: 1, agent: "codex:s1:lead", file: "cart.ts", text: "Possible conflict: src/cart.ts was also edited 1m ago by Kim" });
  await expect.poll(() => r.sessions.notes("s1").waiting.length, { timeout: 10000 }).toBe(1);
  expect(r.queued).toEqual([]);
  // Its footer is read: it is on a screen.
  expect(await r.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 258400, used: true, at: Date.now() })).toEqual([{ type: "agent-answer" }]);
  await expect.poll(() => r.queued, { timeout: 10000 }).toEqual(["Isoplan: check whether your change to cart.ts conflicts with someone else's."]);
  // The tool it asks for the note with has it, and then nothing does.
  const [note] = await r.say({ type: "agent-notes", source: "codex", session: "s1", thread: "s1" });
  expect(note!.context).toMatch(/^Possible conflict: src\/cart\.ts was also edited 1m ago by Kim/);
  expect(await r.say({ type: "agent-notes", source: "codex", session: "s1", thread: "s1" })).toEqual([{ type: "agent-answer" }]);
  // What it is told when the sentence comes back all the same.
  expect((await r.event(lead.prompt("Isoplan: check whether your change to cart.ts conflicts with someone else's.")))!.context).toMatch(/nothing left to check/);
});

test("a late reply to the agent's question starts it with one plain sentence, and is read once it has it; an expert's isn't for it", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const lead = by("s1", repo, { start: Date.now() - 5_000 });
  const r = await runner(claudeDir);
  const { lines } = await r.connect("s1", repo);
  for (const e of [lead.prompt("Fix the cart"), lead.patch("src/cart.ts"), lead.stop()]) await r.event(e);
  await expect.poll(() => JSON.stringify(o.connections.flat()), { timeout: 15000 }).toContain("cart.ts");
  const asked = { type: "asked", v: 1, question: "q1", text: "Why the voucher table?", owner: "Kim" } as const;
  o.say({ ...asked, state: "queued" });
  o.say({ ...asked, question: "q0", state: "answered", answer: "An expert's", expert: "decisions" });
  o.say({ ...asked, state: "answered", answer: "For the audit." });
  await expect.poll(() => r.sessions.notes("s1").waiting.length, { timeout: 10000 }).toBe(1);
  await r.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 258400, used: true, at: Date.now() });
  await expect.poll(() => r.queued, { timeout: 10000 }).toEqual(["Isoplan: a reply to your question to the earlier session has come. Read it and go on."]);
  expect(r.read).toEqual([]);
  const told = (await r.event(lead.prompt(r.queued[0]!)))!.context as string;
  expect(told).toMatch(/late reply to your question q1[^]*> For the audit\./);
  expect(told).not.toContain("An expert's");
  await expect.poll(() => r.read).toEqual([{ session: "s1", cwd: repo.replaceAll("\\", "/"), server: o.url, question: "q1" }]);
  // Its window hears nothing of it: there is nothing there to tell the agent twice.
  expect(lines.some((line) => line.type === "asked")).toBe(false);
});

test("a note from another part of Isoplan's app reaches the agent like the office's own, says when it has, and can be taken back; one too long for a tool's answer comes in two, each saying so", async () => {
  const { claudeDir, repo } = computerWithRepo("ws://127.0.0.1:9/data-layer");
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const r = await runner(claudeDir);
  const { lines } = await r.connect("s1", repo);
  const lead = by("s1", repo, { start: Date.now() - 60_000 });
  const had: string[] = [];
  await r.event(lead.prompt("Fix the cart"));
  // In a script of three bytes a character, 5,000 characters are too long for Codex, which counts bytes.
  await r.codex.note("s1", { line: null, text: "請".repeat(5000), key: "m1", isNeverSaved: true }, () => void had.push("m1"));
  await r.codex.note("s1", { line: null, text: "Never told", key: "m2", isNeverSaved: true }, () => void had.push("m2"));
  await r.codex.dropNotes("s1", (key) => key === "m2");
  const first = (await r.event(lead.done()))!.context as string;
  expect(Buffer.byteLength(first)).toBeLessThanOrEqual(9000);
  expect(first).toMatch(/^請+\n\n\(Isoplan: this goes on\./);
  expect(had).toEqual([]);
  const second = (await r.event(lead.done()))!.context as string;
  expect(second).toMatch(/^\(Isoplan: this goes on from the last part[^)]*\)\n\n請+$/);
  expect((first + second).match(/請/g)).toHaveLength(5000);
  await expect.poll(() => had).toEqual(["m1"]);
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });

  // One that starts the agent does so in a session whose footer isn't Isoplan's too.
  await r.event(lead.stop());
  await r.codex.note("s1", { line: null, text: "Quiet", key: "m3" });
  await r.codex.note("s1", { line: "Isoplan: Noor has a point for you.", text: "Use a table.", key: "p1" });
  await expect.poll(() => lines.filter(({ type }) => type === "is-window-open").length).toBe(1);
  await r.say({ type: "agent-window", source: "codex", session: "s1", at: Date.now() });
  await expect.poll(() => r.queued).toEqual(["Isoplan: Noor has a point for you."]);
  expect((await r.event(lead.prompt(r.queued[0]!)))!.context).toBe("Use a table.\n\nQuiet");
});

test("a session whose footer isn't Isoplan's is asked whether its window is open once there is something to start its agent for, and is started when it says so", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const lead = by("s1", repo, { start: Date.now() - 60_000 });
  const r = await runner(claudeDir);
  const { lines } = await r.connect("s1", repo);
  const asked = () => lines.filter(({ type }) => type === "is-window-open").length;
  const open = () => r.say({ type: "agent-window", source: "codex", session: "s1", at: Date.now() });
  for (const e of [lead.prompt("Fix the cart"), lead.patch("src/cart.ts")]) await r.event(e);
  await expect.poll(() => JSON.stringify(o.connections.flat()), { timeout: 15000 }).toContain("cart.ts");
  const reply = { type: "asked", v: 1, question: "q1", text: "Why the voucher table?", owner: "Kim", state: "answered", answer: "For the audit." } as const;
  o.say(reply);
  await expect.poll(() => r.sessions.notes("s1").waiting.length, { timeout: 10000 }).toBe(1);
  // While the agent works there is nothing to ask for, and its window being open starts nothing.
  await open();
  expect([asked(), r.queued]).toEqual([0, []]);
  await r.event(lead.stop());
  await expect.poll(asked).toBe(1);
  expect(r.queued).toEqual([]);
  await open();
  await expect.poll(() => r.queued.length).toBe(1);
  await r.event(lead.prompt(r.queued[0]!));
  // The person stops the next turn: their session is left alone.
  await r.event(lead.interrupt());
  o.say({ ...reply, question: "q2" });
  await expect.poll(() => r.sessions.notes("s1").waiting.length, { timeout: 10000 }).toBe(1);
  await open();
  expect([asked(), r.queued.length]).toEqual([1, 1]);
});

test("a rejected handover is told to the agent of the session that is shown it, in Claude Code's own words, even one nothing was heard of yet", async () => {
  const { claudeDir, repo } = computerWithRepo("ws://127.0.0.1:9/data-layer");
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const r = await runner(claudeDir);
  await r.connect("s1", repo);
  const rejection = { type: "handover-rejected", server: "ws://acme", id: "h1", by: "Kim", repo: "app" } as const;
  r.codex.rejected("s1", { ...rejection, reason: "I am away" });
  r.codex.rejected("s1", { ...rejection, reason: "I am away" });
  r.codex.rejected("s1", { ...rejection, id: "h2" });
  await expect.poll(() => r.sessions.notes("s1").waiting.length).toBe(2);
  const lead = by("s1", repo, { start: Date.now() - 5_000 });
  expect((await r.event(lead.prompt("Fix the cart")))!.context).toBe('Isoplan: Kim rejected your handover in app: "I am away"\n\nIsoplan: Kim rejected your handover in app.');
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });
});

test("before its first prompt a session on a computer that isn't paired is given the link, and the office's name once it is; no office hears of it", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  const pairLinks = createPairLinks();
  let isPaired = false;
  let isAway = false;
  const approved = { refresh: async () => {}, repos: () => (isPaired ? new Set(["github.com/team/app"]) : null), version: () => (isPaired ? "v1" : null), problem: () => (isPaired ? null : "pairing") };
  const r = await runner(claudeDir, {
    config: async () => ({ ...defaults, servers: [{ label: "Acme", server: o.url }], runnerRetrySeconds: 0.05 }),
    shared: (() => ({ approved })) as never,
    pairLinks,
    officeTakes: () => (isAway ? null : true),
    isOfficeAway: () => isAway,
  });
  const { lines } = await r.connect("s1", repo);
  const ofOffice = () => lines.filter(({ type }) => type === "status" || type === "pair").map(({ state, url }) => state ?? url);
  await expect.poll(ofOffice, { timeout: 10000 }).toEqual(["pairing"]);
  pairLinks.pair({ type: "pair", server: o.url, label: "Acme", url: "https://acme.example/pair/k1", expires: new Date(Date.now() + 60_000).toISOString() });
  await expect.poll(ofOffice, { timeout: 10000 }).toEqual(["pairing", "https://acme.example/pair/k1"]);
  isPaired = true;
  await expect.poll(ofOffice, { timeout: 10000 }).toEqual(["pairing", "https://acme.example/pair/k1", "waiting"]);
  // The office goes away and comes back while nobody types: it is never said to be ready meanwhile.
  isAway = true;
  await expect.poll(() => ofOffice().at(-1), { timeout: 10000 }).toBe("disconnected");
  isAway = false;
  await expect.poll(() => ofOffice().at(-1), { timeout: 10000 }).toBe("waiting");
  expect(o.connections).toEqual([]);
});

test("a session that the app of an earlier version still reports, as it is replaced, is reported once that one has let go of it, with no new prompt", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  // A live process of its own stands in for the earlier one.
  const earlier = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
  closing.push(() => earlier.kill());
  const lock = path.join(claudeDir, "isoplan", "live", "s1.json");
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ pid: earlier.pid, source: "codex", detached: true, runner: true, cwd: repo }));
  const r = await runner(claudeDir);
  await r.connect("s1", repo);
  await r.event(by("s1", repo, { start: Date.now() - 5_000 }).prompt("Fix the cart"));
  const log = () => fs.readFileSync(path.join(claudeDir, "isoplan", "logs", "s1.log"), "utf8");
  await expect.poll(log, { timeout: 15000 }).toContain("already reports this session");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(o.connections).toEqual([]);
  // Nor is it tried again and again meanwhile.
  expect(log().match(/already reports this session/g)).toHaveLength(1);
  earlier.kill();
  await expect.poll(() => o.connections.flat().map(({ type }) => type), { timeout: 10000 }).toContain("hello");
  expect(r.codex.reporting.reporting()).toEqual(["s1"]);
});

test("a new connection of a session that is still reported is given each office's last status line", async () => {
  const o = await standInOffice();
  closing.push(o.close);
  const { claudeDir, repo } = computerWithRepo(o.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const r = await runner(claudeDir);
  const first = await r.connect("s1", repo);
  await r.event(by("s1", repo, { start: Date.now() - 5_000 }).prompt("Fix the cart"));
  const states = (lines: Record<string, unknown>[]) => lines.flatMap((l) => (l.type === "status" ? [l.state] : []));
  await expect.poll(() => states(first.lines).at(-1), { timeout: 15000 }).toBe("connected");
  first.close();
  await expect.poll(() => r.codex.reporting.reporting()).toEqual(["s1"]);
  const second = await r.connect("s1", repo);
  await expect.poll(() => states(second.lines)).toEqual(["connected"]);
  expect(o.connections).toHaveLength(1);
});
