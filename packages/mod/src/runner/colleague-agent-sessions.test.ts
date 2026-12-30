// A colleague's Codex session in a multiplayer session (isoplan-app#530) through all of the runner's own
// parts, with a stand-in office: what goes into its agent and when, what the office hears of that, and
// what is left on the computer.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { TOOL_CONTEXT_MAX_BYTES } from "../codex/hook-tool/context-limit.js";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import { computerWithRepo, standInOffice, type Message } from "../data-layer/hook-fed-fixture.js";
import { closing, runner } from "./agent-sessions-fixture.js";

vi.setConfig({ testTimeout: 60000 });
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});
const soon = { timeout: 20000 };
const LINE = "Isoplan: there is news of what you sent Adam. Your agent will say what it is.";

const state = (more: object = {}): Message => ({ type: "multiplayer-state", v: 1, sessions: [{ id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true, liveSeconds: 0, ...more }] });
const heard = (...said: [id: string, text: string][]): Message => ({ type: "multiplayer-heard", v: 1, multiplayer: "mp-1", said: said.map(([id, text], i) => ({ id, from: i % 2 ? "agent" : "owner", at: new Date(Date.parse("2026-12-29T12:00:00Z") + Number(id.slice(1)) * 1000).toISOString(), text })) });
const outcome = (more: object = {}): Message => ({ type: "multiplayer-point", v: 1, point: { id: "mpp-1", multiplayer: "mp-1", kind: "blocker", from: "Noor", text: "Orders lock.", round: 1, revision: 2, state: "used", by: "agent", words: "MOVED IT BEFORE THE LOCK", at: "2026-12-29T12:00:00.000Z", ...more } });

/** Noor's computer, whose session "s1" looks at Adam's work; `run` starts the app on it. */
async function noors() {
  const office = await standInOffice();
  closing.push(office.close);
  const { claudeDir, repo } = computerWithRepo(office.url);
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ server: office.url, streamSeconds: 0.2 }));
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const run = async () => {
    const r = await runner(claudeDir);
    if (!r.colleagues.get("s1")) await r.colleagues.add({ session: "s1", server: office.url, owner: "Adam", at: "2026-12-29T10:00:00.000Z" });
    return { ...r, ...(await r.connect("s1", repo, { multiplayer: true })) };
  };
  return {
    office,
    run,
    lead: by("s1", repo, { start: Date.now() - 60_000 }),
    of: (type: string) => office.connections.flat().filter((m) => m.type === type),
    files: () => fs.readdirSync(claudeDir, { recursive: true, withFileTypes: true }).flatMap((f) => (f.isFile() ? [fs.readFileSync(path.join(f.parentPath, f.name), "utf8")] : [])).join("\n"),
  };
}
type Run = Awaited<ReturnType<Awaited<ReturnType<typeof noors>>["run"]>>;
const linked = async (o: Awaited<ReturnType<typeof noors>>, links = 1) => {
  await expect.poll(() => o.of("hello").length, soon).toBe(links);
  o.office.say(state());
};
const waits = (r: Run, count: number) => expect.poll(() => r.sessions.notes("s1").waiting.length, soon).toBe(count);

test("the conversation goes in with what the agent does next, never by a turn of its own, and nothing of it is left on the computer or goes to the session's screen", async () => {
  const o = await noors();
  const r = await o.run();
  await r.event(o.lead.start());
  await r.event(o.lead.prompt("Look at it"));
  await linked(o);
  o.office.say(heard(["s1", "ADAMS WORDS"], ["s2", "HIS AGENTS WORDS"]));
  await waits(r, 2);
  // The turn ends as it would have, and the idle session on a screen isn't started for it.
  expect(await r.event(o.lead.stop())).not.toHaveProperty("hold");
  for (let i = 0; i < 4; i++) await r.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 1, used: true, at: Date.now() });
  expect(r.queued).toEqual([]);
  expect(o.of("multiplayer-heard-taken")).toEqual([]);
  expect(o.files()).not.toMatch(/ADAMS WORDS|HIS AGENTS WORDS/);
  expect((await r.event(o.lead.prompt("What do they say?")))!.context).toMatch(/^Isoplan: what Adam and their agent wrote[^]*Adam:\n> ADAMS WORDS\n\nAdam's agent:\n> HIS AGENTS WORDS$/);
  await expect.poll(() => o.of("multiplayer-heard-taken").at(-1), soon).toMatchObject({ multiplayer: "mp-1", until: "2026-12-29T12:00:02.000Z" });
  expect(JSON.stringify(r.lines)).not.toMatch(/ADAMS WORDS|HIS AGENTS WORDS/);
  expect(o.files()).not.toMatch(/ADAMS WORDS|HIS AGENTS WORDS/);
});

test("a lot of it goes in over the next answers, none longer than Codex keeps whole, and all of it once", async () => {
  const o = await noors();
  const r = await o.run();
  await r.event(o.lead.start());
  await r.event(o.lead.prompt("Look at it"));
  await linked(o);
  o.office.say(heard(...Array.from({ length: 7 }, (_, i): [string, string] => [`s${i + 1}`, `<${i + 1}> ${"é ".repeat(1400)}`]), ["s8", `<8> ${"x".repeat(7900)} <8 ends>`]));
  await waits(r, 8);
  const got: string[] = [];
  for (let i = 0; i < 12 && r.sessions.notes("s1").waiting.length; i++) got.push((await r.event(o.lead.done()))!.context as string);
  expect(got.length).toBeGreaterThan(3);
  for (const text of got) expect(Buffer.byteLength(text)).toBeLessThanOrEqual(TOOL_CONTEXT_MAX_BYTES);
  for (let i = 1; i <= 8; i++) expect(got.join("\n").split(`<${i}>`), String(i)).toHaveLength(2);
  expect(got.join("\n")).toContain("<8 ends>");
  await expect.poll(() => o.of("multiplayer-heard-taken").at(-1), soon).toMatchObject({ until: "2026-12-29T12:00:08.000Z" });
});

test("an outcome starts the idle agent with a plain line, once, also after the app started again; the conversation it hadn't got comes again", async () => {
  const o = await noors();
  const r = await o.run();
  for (const e of [o.lead.start(), o.lead.prompt("Tell him"), o.lead.stop()]) await r.event(e);
  await linked(o);
  o.office.say(outcome());
  const read = (run: Run) => run.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 1, used: true, at: Date.now() });
  await expect.poll(async () => (await read(r), r.queued), { ...soon, interval: 300 }).toEqual([LINE]);
  expect((await r.event(o.lead.prompt(LINE)))!.context).toMatch(/MOVED IT BEFORE THE LOCK[^]*Tell your person/);
  await expect.poll(() => o.of("multiplayer-point-shown"), soon).toMatchObject([{ point: "mpp-1", revision: 2 }]);
  await r.event(o.lead.stop());
  expect(o.files()).not.toContain("MOVED IT BEFORE THE LOCK");
  o.office.say(heard(["s1", "ADAMS WORDS"]));
  await waits(r, 1);
  await r.stop();

  const again = await o.run();
  await again.event(o.lead.prompt("Anything new?"));
  await linked(o, 2);
  o.office.say(outcome());
  o.office.say(heard(["s1", "ADAMS WORDS"]));
  await waits(again, 1);
  await expect.poll(() => o.of("multiplayer-point-shown").length, soon).toBe(2);
  const { context } = (await again.event(o.lead.done()))!;
  expect(context).toContain("ADAMS WORDS");
  expect(context).not.toContain("MOVED IT");
});

test("once it ended the agent reads that beside what comes next, and once its person ended it, nothing more of the conversation", async () => {
  const o = await noors();
  const r = await o.run();
  await r.event(o.lead.start());
  await r.event(o.lead.prompt("Look at it"));
  await linked(o);
  o.office.say(heard(["s1", "ADAMS WORDS"]));
  await waits(r, 1);
  r.codex.askedMultiplayer("s1", { do: "end", server: o.office.url, key: "k", personKey: "p", multiplayer: "mp-1" }, { text: "" });
  await waits(r, 0);
  o.office.say(state({ state: "ended", ended: "Noor ended it.", news: true }));
  await waits(r, 1);
  expect((await r.event(o.lead.stop()))!.hold).toBeUndefined();
  expect((await r.event(o.lead.prompt("Thanks")))!.context).toMatch(/^Isoplan: the multiplayer session with Adam has ended\. The reason: Noor ended it\./);
});
