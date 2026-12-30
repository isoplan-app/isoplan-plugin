// An owner's Codex session in a multiplayer session (isoplan-app#530) through all of the runner's own parts,
// with a stand-in office: what its agent is told, what the colleague's side is sent, and what is left on
// the computer.

import type { MultiplayerFact } from "@isoplan/protocol";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { Turn } from "../codex/interface/session-reader.js";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import { computerWithRepo, standInOffice, type Message } from "../data-layer/hook-fed-fixture.js";
import type { MultiplayerRequest } from "../multiplayer/request.js";
import { closing, runner } from "./agent-sessions-fixture.js";

vi.setConfig({ testTimeout: 60000 });
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});
const soon = { timeout: 20000 };
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 1500));
const LINE = "Isoplan: a message from Adam has come. Your agent is answering it now.";

const state = (more: object = {}): Message => ({ type: "multiplayer-state", v: 1, sessions: [{ id: "mp-1", role: "owner", other: "Adam", state: "live", listening: true, liveSeconds: 0, ...more }] });
const point = (more: object = {}): Message => ({ type: "multiplayer-point", v: 1, point: { id: "mpp-1", multiplayer: "mp-1", kind: "question", from: "Adam", text: "ADAMS WORDS", round: 1, revision: 1, state: "sent", at: new Date().toISOString(), ...more } });

async function owners() {
  const office = await standInOffice();
  closing.push(office.close);
  const { claudeDir, repo } = computerWithRepo(office.url);
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ server: office.url, streamSeconds: 0.2 }));
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const turns: Turn[] = [];
  const requests: MultiplayerRequest[] = [];
  const run = () => runner(claudeDir, {}, { multiplayer: { request: async ({ request }) => (requests.push(request), { text: "" }), said: { newestTurns: async () => ({ turns: structuredClone(turns), hasEarlier: false }), beganBy: async () => "person" } } });
  const all = () => office.connections.flat();
  return {
    office,
    claudeDir,
    repo,
    turns,
    requests,
    run,
    lead: by("s1", repo, { start: Date.now() - 60_000 }),
    of: (type: string) => all().filter((m) => m.type === type),
    said: () => all().flatMap((m) => (m.type === "multiplayer-said" ? (m as unknown as { said: { from: string; text?: string }[] }).said.map(({ from, text }) => `${from}: ${text}`) : [])),
  };
}
type Runner = Awaited<ReturnType<typeof runner>>;
/** Its footer is read until the agent is started, with this line. */
const startedWith = async (r: Runner, line: string, times = 1) =>
  expect.poll(async () => (await r.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 1, used: true, at: Date.now() }), r.queued.filter((l) => l === line).length), { ...soon, interval: 300 }).toBe(times);

test("a colleague's message starts the owner's agent, its office hears that it has it, and none of it is left on the computer, also after a restart", async () => {
  const o = await owners();
  const r = await o.run();
  await r.connect("s1", o.repo, { multiplayer: true });
  for (const e of [o.lead.start(), o.lead.prompt("Add a limit"), o.lead.stop()]) await r.event(e);
  await expect.poll(() => o.of("hello").length, soon).toBeGreaterThan(0);
  await aWhile();
  o.office.say(state());
  o.office.say(point());
  await startedWith(r, LINE);
  const files = () => fs.readdirSync(o.claudeDir, { recursive: true, withFileTypes: true }).flatMap((f) => (f.isFile() ? [fs.readFileSync(path.join(f.parentPath, f.name), "utf8")] : []));
  expect(files().join("\n")).not.toContain("ADAMS WORDS");
  const told = (await r.event(o.lead.prompt(LINE)))!.context as string;
  expect(told).toMatch(/ADAMS WORDS[^]*mpp-1/);
  await expect.poll(() => o.of("multiplayer-point-shown"), soon).toMatchObject([{ point: "mpp-1", revision: 1 }]);
  await r.event(o.lead.stop());
  expect(files().join("\n")).not.toContain("ADAMS WORDS");
  await r.stop();

  // The office sends what is still open on every connection. The agent has it, so it isn't told again, but it is reminded.
  const again = await o.run();
  await again.connect("s1", o.repo, { multiplayer: true });
  await again.event(o.lead.prompt("Anything else?"));
  await expect.poll(() => o.office.connections.length, soon).toBeGreaterThan(1);
  await aWhile();
  o.office.say(state());
  o.office.say(point());
  await expect.poll(() => o.of("multiplayer-point-shown").length, soon).toBe(2);
  expect((await again.event(o.lead.done()))!.context).toBeUndefined();
  await again.event(o.lead.stop());
  await startedWith(again, "Isoplan: Adam is still waiting for an answer. Your agent is giving it now.");
  expect(again.queued).not.toContain(LINE);
  // Its outcome, given meanwhile, ends that.
  again.codex.askedMultiplayer("s1", { do: "give-outcome", server: o.office.url, key: "k", point: "mpp-1", outcome: "answered", words: "Yes." }, { text: "told" });
  expect((await again.event(o.lead.prompt(again.queued.at(-1)!)))!.context).not.toContain("ADAMS WORDS");
});

test("the conversation goes to the colleague from when they joined, in a session that was open before, and stops as its person ends it", async () => {
  const o = await owners();
  o.turns.push({ id: "t0", said: [{ id: "a", by: "person", at: Date.now() - 60_000, text: "BEFORE THEY JOINED" }] });
  const r = await o.run();
  const { lines } = await r.connect("s1", o.repo, { multiplayer: true });
  await r.event(o.lead.start());
  await r.event(o.lead.prompt("Add a limit"));
  await expect.poll(() => o.of("hello").length, soon).toBe(1);
  await aWhile();
  o.office.say(state());
  await expect.poll(() => lines.filter((l) => l.type === "multiplayer-state").length, soon).toBe(1);
  o.turns.push({ id: "t1", said: [{ id: "b", by: "person", at: Date.now() + 500, text: "Use a table" }, { id: "c", by: "agent", at: Date.now() + 600, text: "My key is AKIAABCDEFGHIJKLMNOP" }] });
  await r.event(o.lead.done());
  await expect.poll(o.said, soon).toEqual(["owner: Use a table", expect.stringMatching(/^agent: /)]);

  // A new process of the session's own, as Codex starts one again.
  const second = await r.connect("s1", o.repo, { multiplayer: true });
  await expect.poll(() => second.lines.filter((l) => l.type === "multiplayer-state").length, soon).toBe(1);
});

test("what waited here for the office and was refused reaches the agent of a Codex session, beside its session", async () => {
  const o = await owners();
  const r = await o.run();
  expect(r.codex.telling("s1")).toBeNull();
  const { lines } = await r.connect("s1", o.repo, { multiplayer: true });
  for (const e of [o.lead.start(), o.lead.prompt("Add a limit"), o.lead.stop()]) await r.event(e);
  r.codex.telling("s1")!.send({ type: "held-ended", what: "invitation", key: "k", text: "Isoplan: nobody by that name." });
  await expect.poll(() => lines, soon).toContainEqual({ type: "held-ended", what: "invitation", key: "k", text: "Isoplan: nobody by that name." });
  const line = "Isoplan: your office refused what waited to be sent. Your agent is putting it right.";
  await startedWith(r, line);
  expect((await r.event(o.lead.prompt(line)))!.context).toBe("Isoplan: nobody by that name.");
});

test("the person of a session that took another's place in the window, or was forked from it, is told that the multiplayer session stayed there; a side chat's isn't", async () => {
  const o = await owners();
  const r = await o.run();
  const first = await r.connect("s1", o.repo, { multiplayer: true });
  for (const e of [o.lead.start(), o.lead.prompt("Add a limit"), o.lead.stop()]) await r.event(e);
  await expect.poll(() => o.of("hello").length, soon).toBe(1);
  await aWhile();
  o.office.say(state());
  await expect.poll(() => first.lines.map(({ type }) => type), soon).toContain("multiplayer-state");
  const footer = (session: string) => r.say({ type: "agent-footer", source: "codex", session, name: null, contextWindow: 1, used: true, at: Date.now() });
  const left = { type: "multiplayer-left-behind", role: "owner", state: "live", other: "Adam" };
  const begins = async (session: string, source: string, transcript: string | null) => {
    const { lines } = await r.connect(session, o.repo, { multiplayer: true });
    const its = by(session, o.repo, { start: Date.now() - 5000 });
    const start = its.start(source);
    await r.event({ ...start, data: { ...start.data, transcript_path: transcript }, ...(source === "fork" && { forkedFrom: { sessions: ["s1"], isAll: true } }) } as typeof start);
    return { lines, its };
  };
  expect((await begins("side", "fork", null)).lines).not.toContainEqual(left);
  const { lines } = await begins("fork", "fork", "/t");
  await expect.poll(() => lines, soon).toContainEqual(left);

  for (let i = 0; i < 2; i++) await footer("s1");
  const next = await r.connect("next", o.repo, { multiplayer: true });
  const its = by("next", o.repo, { start: Date.now() - 5000 });
  await footer("next");
  for (const e of [its.start("clear"), its.prompt("Something else")]) await r.event(e);
  await expect.poll(async () => (await footer("next"), next.lines), { ...soon, interval: 500 }).toContainEqual(left);
});

test("so is the person of one whose invitation still waits here for the office, until that has it or refused it", async () => {
  const o = await owners();
  const r = await o.run();
  await r.connect("s1", o.repo, { multiplayer: true });
  for (const e of [o.lead.start(), o.lead.prompt("Add a limit"), o.lead.stop()]) await r.event(e);
  await expect.poll(() => o.of("hello").length, soon).toBe(1);
  /** What a fork's person is told of the session it was made from. */
  let forks = 0;
  const forked = async () => {
    const session = `f${++forks}`;
    const { lines } = await r.connect(session, o.repo, { multiplayer: true });
    const start = by(session, o.repo, { start: Date.now() - 5000 }).start("fork");
    await r.event({ ...start, data: { ...start.data, transcript_path: "/t" }, forkedFrom: { sessions: ["s1"], isAll: true } } as typeof start);
    return lines.filter(({ type }) => type === "multiplayer-left-behind");
  };
  const invites = (key: string, told: { text: string; held?: true }) => r.codex.askedMultiplayer("s1", { do: "invite", servers: [o.office.url], key, personKey: "p", person: "adam", title: "T", summary: "S", brief: "B" }, told);
  const waits = [{ type: "multiplayer-left-behind", role: "owner", state: "held", other: "adam" }];
  invites("k1", { text: "It waits.", held: true });
  expect(await forked()).toEqual(waits);
  const tell = (line: Parameters<NonNullable<ReturnType<typeof r.codex.telling>>["send"]>[0]) => r.codex.telling("s1")!.send(line);
  // Another's end is nothing to this one.
  tell({ type: "held-ended", what: "message", key: "k1", text: "No." });
  expect(await forked()).toEqual(waits);
  tell({ type: "held-ended", what: "invitation", key: "k1", text: "Nobody by that name." });
  expect(await forked()).toEqual([]);

  invites("k2", { text: "It waits.", held: true });
  const stands = (sessions: MultiplayerFact[]) => tell({ type: "multiplayer-state", v: 1, sessions, server: o.office.url });
  // A state from before the office had it says nothing of it.
  stands([]);
  expect(await forked()).toEqual(waits);
  stands([{ id: "mp-1", role: "owner", other: "Adam", state: "invited", listening: false }]);
  expect(await forked()).toEqual([{ ...waits[0], state: "invited", other: "Adam" }]);
  stands([]);
  expect(await forked()).toEqual([]);
});
