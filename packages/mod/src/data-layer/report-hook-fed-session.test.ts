// The report loop (report-session.ts) for a session of another coding agent, whose facts come from its
// hooks, against a stand-in office server: nothing at all goes to an office that didn't say it takes
// that agent's sessions, and to one that does it goes as that agent's, with none of what is Claude Code's.

import fs from "node:fs";
import path from "node:path";
import { FactsSchema } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import type { DataLayerLine } from "../lines.js";
import { createAgentSessions } from "./agent-events/sessions.js";
import { by } from "./agent-events/sessions-fixture.js";
import { defaults, modDir } from "./fixture.js";
import { computerWithRepo, standInOffice } from "./hook-fed-fixture.js";
import { introducedPath, introduceOnce } from "./introduced.js";
import { nodeIo } from "./io.js";
import { reportSession } from "./report-session.js";

vi.setConfig({ testTimeout: 30000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

async function office() {
  const o = await standInOffice();
  closing.push(o.close);
  return o;
}

/** Codex session s1 in a repo of the office's, one edit in, reported as the runner reports it. */
async function codexSession(url: string, takes: () => boolean | null, { isOnScreen = (): boolean => true, isOfficeAway = (): boolean => false } = {}) {
  const { claudeDir, repo } = computerWithRepo(url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);

  const sessions = createAgentSessions("codex", { ...nodeIo(), claudeDir, windows: process.platform === "win32", log: () => {} }, () => defaults);
  const s = by("s1", repo, { start: Date.now() - 20_000 });
  for (const event of [s.start(), s.prompt("secret plans"), s.model({ input: 100, output: 5 }), s.patch("cart.ts")]) await sessions.take(event);
  await sessions.footer("s1", { name: "secret plans", contextWindow: 258400, used: true, at: Date.now() });

  const lines: DataLayerLine[] = [];
  let stop = () => {};
  const closed = new Promise<void>((resolve) => (stop = resolve));
  const ended = reportSession({ sessionId: "s1", cwd: repo, by: "hooks", appDir: modDir, emit: (l) => void lines.push(l), closed, isOff: async () => false, source: { source: "codex", read: sessions.read, officeTakes: takes, isOfficeAway, isOfficeUnpaired: () => false, onPaired: () => {}, isOnScreen } });
  closing.push(async () => (stop(), await ended));
  const states = () => lines.flatMap((l) => (l.type === "status" ? [l.state] : [])).filter((state, i, all) => state !== all[i - 1]);
  return { claudeDir, repo, sessions, s, lines, states, logged: () => lines.flatMap((l) => (l.type === "log" ? [l.text] : [])).join("\n") };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("an office that didn't say it takes codex receives nothing at all, not even a connection, and the person is told it needs updating", async () => {
  const o = await office();
  const c = await codexSession(o.url, () => false);
  await expect.poll(c.states, { timeout: 15000 }).toContain("source-not-taken");
  await wait(2500);
  expect(o.connections).toEqual([]);
  expect(c.logged()).toContain("is from before codex sessions");
});

test("while the office hasn't said yet, nothing is sent; once it says it does, the session is there within seconds, and it stops once it says it doesn't", async () => {
  const o = await office();
  let takes: boolean | null = null;
  let isAway = false;
  const c = await codexSession(o.url, () => takes, { isOfficeAway: () => isAway });
  await expect.poll(c.states, { timeout: 15000 }).toContain("waiting");
  await wait(2500);
  expect(o.connections).toEqual([]);
  expect(c.states()).toEqual(["waiting"]);
  // Nobody is told an office is ready that can't be reached.
  isAway = true;
  await expect.poll(c.states, { timeout: 10000 }).toEqual(["waiting", "disconnected"]);
  isAway = false;
  expect(o.connections).toEqual([]);

  takes = true;
  await expect.poll(() => o.connections.at(-1)?.map((m) => m.type), { timeout: 10000 }).toEqual(expect.arrayContaining(["hello", "full"]));
  // The runner's own link to the office drops, which says nothing about the server this one is on.
  takes = null;
  await wait(2500);
  expect(o.connections).toHaveLength(1);
  // The office came back as an earlier version, and says so to the runner: this session's link stays away.
  o.drop();
  takes = false;
  await expect.poll(c.states, { timeout: 10000 }).toContain("source-not-taken");
  await wait(2500);
  expect(o.connections).toHaveLength(1);
});

test("the office gets the session as Codex's, from the person this machine is paired as, with nothing that is only Claude Code's and nothing the person typed", async () => {
  const o = await office();
  const c = await codexSession(o.url, () => true);
  const sent = () => o.connections.flat();
  await expect.poll(() => sent().some((m) => m.type === "full"), { timeout: 15000 }).toBe(true);
  const hello = sent().find((m) => m.type === "hello")!;
  expect(hello).toMatchObject({ source: "codex", session: "codex:s1", account: { id: "claude:acc-1", name: "Sam" }, project: { id: "github.com/team/app" } });
  const facts = FactsSchema.parse((sent().find((m) => m.type === "full") as unknown as { facts: unknown }).facts);
  expect(facts.session).toMatchObject({ source: "codex", lead: "codex:s1:lead", title: "voucher-fix", titleFrom: "branch", hooks: true, contextWindow: 258400 });
  expect(facts.session.takesMessages).toBe(undefined);
  expect(facts.session.asksExperts).toBe(undefined);
  expect(facts.session.multiplayer).toBe(undefined);
  // Its files go once the office's welcome says it reads them, by key and name, never by path.
  const edits = () => sent().flatMap((m) => (m.type === "changes" ? ((m as { upsert?: { edits?: unknown[] } }).upsert?.edits ?? []) : []));
  await expect.poll(edits, { timeout: 10000 }).toMatchObject([{ agent: "codex:s1:lead", name: "cart.ts", key: expect.stringMatching(/^[0-9a-f]{32}$/), branch: "voucher-fix" }]);
  expect(edits()[0]).not.toHaveProperty("file");
  // What counts a session toward the plan: its lead's usage, and its turn closed.
  expect(facts.agents[0]).toMatchObject({ status: "working", usage: { input: 100, output: 5, context: 100 } });
  await c.sessions.take(c.s.stop("All done."));
  await expect.poll(() => JSON.stringify(sent().slice(-2)), { timeout: 10000 }).toMatch(/"status":"idle"/);
  expect(JSON.stringify(sent())).not.toContain("secret plans");
  // Nothing is asked of Claude Code: no title written by its model, no files for its hooks module, no update.
  expect([...new Set(c.lines.map((l) => l.type))].filter((t) => !["status", "log", "introduce"].includes(t))).toEqual([]);
  // The session's lock says whose it is and where it runs, so its folder counts as in use (handoff/in-use.ts).
  expect(JSON.parse(fs.readFileSync(path.join(c.claudeDir, "isoplan", "live", "s1.json"), "utf8"))).toMatchObject({ source: "codex", cwd: c.repo, pid: process.pid });
});

test("the first Codex session connected that a person can see introduces Isoplan's commands, and no later one does", async () => {
  const introductions = (c: Awaited<ReturnType<typeof codexSession>>) => c.lines.filter((l) => l.type === "introduce").length;
  const o = await office();
  // Run with nothing on a screen, as `codex exec` is.
  const unseen = await codexSession(o.url, () => true, { isOnScreen: () => false });
  await expect.poll(unseen.states, { timeout: 15000 }).toContain("connected");
  await wait(500);
  expect(introductions(unseen)).toBe(0);
  expect(fs.existsSync(introducedPath(unseen.claudeDir, "codex"))).toBe(false);

  const first = await codexSession(o.url, () => true);
  await expect.poll(() => introductions(first), { timeout: 15000 }).toBe(1);
  expect(fs.existsSync(introducedPath(first.claudeDir, "codex"))).toBe(true);
  expect(fs.existsSync(introducedPath(first.claudeDir))).toBe(false);
  expect(await introduceOnce(introducedPath(first.claudeDir, "codex"))).toBe(false);
});
