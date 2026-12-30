// What a Codex session is told of a conflict between its agent and another (isoplan-app#490), through all of
// the runner's own parts: which agent gets which note, when, and once; and the line for its person until they
// have read it. How two changes are compared and agreed on is tested in conflicts/, and both with a real
// Codex in kit-codex/conflict-agree.test.ts.

import fs from "node:fs";
import path from "node:path";
import type { ConflictMessage } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import type { BeingSettled } from "../conflicts/being-settled.js";
import type { ConflictsInSessions } from "../conflicts/in-sessions.js";
import type { ConflictNoteLine, ConflictNoticeLine, ConflictsLine } from "../conflicts/lines.js";
import type { ConflictRequest } from "../conflicts/request.js";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import { computerWithRepo, standInOffice } from "../data-layer/hook-fed-fixture.js";
import { closing, runner } from "./agent-sessions-fixture.js";

vi.setConfig({ testTimeout: 60000 });
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});
const soon = { timeout: 20000 };
const LEAD = "codex:s1:lead";
const STARTS = "Isoplan: Sam's agent and yours changed the same lines of a file. Your agent is settling it with the other one now.";
const about = { v: 1, server: "ws://office", id: "cf-1" } as const;
const note = (more: Partial<ConflictNoteLine> = {}): ConflictNoteLine => ({ type: "conflict-note", ...about, agent: LEAD, text: "SAMS LINES. Call agree_on_conflict.", starts: STARTS, ...more });
const notice = (more: Partial<ConflictNoticeLine> = {}): ConflictNoticeLine => ({ type: "conflict-notice", ...about, revision: 3, how: "resolved", with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off first.", ...more });
const offices = { type: "conflict", v: 1, agent: LEAD, file: "cart.ts", key: "ab", text: "Possible conflict: cart.ts was also edited 1m ago by Sam", between: { id: "cf-1", session: "codex:s2", person: "Sam", waitHours: 4 } } as unknown as ConflictMessage;

/** A computer whose app says what a test has it say of the conflicts of the session s1. */
async function computer() {
  const office = await standInOffice();
  closing.push(office.close);
  const { claudeDir, repo } = computerWithRepo(office.url);
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const asked: ConflictRequest[] = [];
  const files: BeingSettled[] = [];
  let tell: ((line: ConflictsLine | ConflictMessage) => void) | null = null;
  const conflicts: ConflictsInSessions = {
    forSession(session, to) {
      expect(session).toBe("codex:s1");
      tell = to;
      return { pass: async () => true, connected() {}, took() {}, disconnected() {}, letGo() {}, ended: () => void (tell = null) };
    },
    closed() {},
    ask: async (_session, request) => (asked.push(request), { text: "Proposed to Sam's agent." }),
    openFiles: () => files,
  };
  const lead = by("s1", repo, { start: Date.now() - 60_000 });
  return {
    claudeDir,
    repo,
    office,
    asked,
    files,
    lead,
    says: (line: ConflictsLine | ConflictMessage) => tell!(line),
    isTold: () => tell !== null,
    async run() {
      const r = await runner(claudeDir, { conflicts });
      const connect = () => r.connect("s1", repo, { agreesOnConflicts: true });
      return { ...r, connect, waiting: () => r.sessions.notes("s1").waiting.map(({ agent, text }) => `${agent}: ${text.split("\n")[0]}`), footer: () => r.say({ type: "agent-footer", source: "codex", session: "s1", name: null, contextWindow: 1, used: true, at: Date.now() }) };
    },
  };
}
type Runner = Awaited<ReturnType<Awaited<ReturnType<typeof computer>>["run"]>>;

async function working() {
  const c = await computer();
  const r = await c.run();
  const { lines } = await r.connect();
  for (const e of [c.lead.start(), c.lead.prompt("Fix the cart")]) await r.event(e);
  await expect.poll(c.isTold, soon).toBe(true);
  return { ...c, r, lines };
}
const startedWith = (r: Runner, line: string) => expect.poll(async () => (await r.footer(), r.queued), { ...soon, interval: 300 }).toEqual([line]);

test("a note goes to its agent once, with its next tool call, and the app hears that it was given; a newer one takes the place of one that wasn't", async () => {
  const { r, says, lead, asked, claudeDir } = await working();
  says(note({ revision: 1 }));
  says(note({ revision: 2, text: "SAMS OTHER LINES" }));
  await expect.poll(r.waiting, soon).toEqual(["s1: SAMS OTHER LINES"]);
  // Another agent's words: in no file of this computer's.
  const files = fs.readdirSync(claudeDir, { recursive: true, withFileTypes: true }).flatMap((f) => (f.isFile() ? [fs.readFileSync(path.join(f.parentPath, f.name), "utf8")] : []));
  expect(files.join("\n")).not.toMatch(/SAMS/);
  expect(await r.event(lead.done())).toMatchObject({ context: "SAMS OTHER LINES" });
  await expect.poll(() => asked, soon).toEqual([{ do: "shown", server: about.server, id: "cf-1", revision: 2 }]);
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });
});

test("an agent that has ended its turn is started with a line its person can read, and has the whole note with it; its turn isn't held for one", async () => {
  const { r, says, lead } = await working();
  says(note());
  await expect.poll(r.waiting, soon).toHaveLength(1);
  // A turn held at its end would send it to a note it can't see.
  expect(await r.event(lead.stop())).toEqual({ type: "agent-answer" });
  await startedWith(r, STARTS);
  expect((await r.event(lead.prompt(STARTS)))!.context).toBe(note().text);
});

test("after its person stopped it the agent isn't started, and has the note with their next prompt", async () => {
  const { r, says, lead } = await working();
  await r.event(lead.interrupt());
  says(note());
  await expect.poll(r.waiting, soon).toHaveLength(1);
  await r.footer();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await r.footer();
  expect(r.queued).toEqual([]);
  expect((await r.event(lead.prompt("Now the invoice")))!.context).toBe(note().text);
});

test("one with nothing to do starts no agent: it goes with the next prompt", async () => {
  const { r, says, lead } = await working();
  await r.event(lead.stop());
  says(note({ quiet: true, starts: undefined, text: "Git can merge the two." }));
  await expect.poll(r.waiting, soon).toHaveLength(1);
  await r.footer();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(r.queued).toEqual([]);
  expect((await r.event(lead.prompt("Now the invoice")))!.context).toBe("Git can merge the two.");
});

test("a subagent's note goes to it, and to its lead once it has finished", async () => {
  const { r, says, lead, repo } = await working();
  const sub = by("s1", repo, { thread: "t2", start: Date.now() - 30_000 });
  await r.event(sub.patch("cart.ts"));
  says(note({ agent: "codex:t2" }));
  await expect.poll(r.waiting, soon).toEqual(["t2: SAMS LINES. Call agree_on_conflict."]);
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });
  says(note({ text: "From your subagent." }));
  await expect.poll(r.waiting, soon).toEqual(["s1: From your subagent."]);
  expect(await r.event(sub.done())).toEqual({ type: "agent-answer" });
  expect((await r.event(lead.done()))!.context).toBe("From your subagent.");
});

test("the office's own note waits while the two are compared, and is given as it always was once they can't be, or once the app has started again", async () => {
  const { r, says, lead, run, isTold } = await working();
  says({ type: "conflict-note-held", ...about, note: offices });
  await expect.poll(r.waiting, soon).toHaveLength(1);
  expect(await r.event(lead.done())).toEqual({ type: "agent-answer" });
  expect(await r.event(lead.stop())).toEqual({ type: "agent-answer" });
  await r.event(lead.prompt("Go on"));
  await r.stop();

  const again = await run();
  const { lines: _ } = await again.connect();
  expect((await again.event(lead.done()))!.context).toMatch(/^Possible conflict: cart\.ts[^]*check_conflict/);
  await expect.poll(isTold, soon).toBe(true);
  says({ type: "conflict-note-held", ...about, id: "cf-2", note: offices });
  says(offices);
  await expect.poll(async () => (await again.event(lead.done()))!.context, soon).toMatch(/^Possible conflict: cart\.ts[^]*check_conflict/);
  // Compared after all: what was held is in its place, or gone.
  says({ type: "conflict-note-held", ...about, note: offices });
  says(note());
  await expect.poll(again.waiting, soon).toContain("s1: SAMS LINES. Call agree_on_conflict.");
  expect((await again.event(lead.done()))!.context).not.toContain("Possible conflict");
  says({ type: "conflict-note-held", ...about, note: offices });
  await expect.poll(again.waiting, soon).toHaveLength(1);
  says({ type: "conflict-note-dropped", ...about });
  await expect.poll(again.waiting, soon).toEqual([]);
});

test("once a session isn't reported any more, only the office's own note is kept for its agent: the app says the others again, or has none by then", async () => {
  const { r, says, lead } = await working();
  says({ type: "conflict-note-held", ...about, id: "cf-2", note: { ...offices, between: { ...offices.between!, id: "cf-2" } } });
  says(note());
  await expect.poll(r.waiting, soon).toHaveLength(2);
  await r.codex.reporting.end("s1", "its window was closed");
  await expect.poll(r.waiting, soon).toEqual([offices.text.split("\n")[0]!].map((text) => `s1: ${text}`));
  await expect.poll(async () => (await r.event(lead.done()))!.context, soon).toMatch(/^Possible conflict: cart\.ts/);
});

test("the person's line goes to each new connection of the session's until they have read it", async () => {
  const { r, says, lines, asked } = await working();
  says(notice());
  await expect.poll(() => lines.filter((l) => l.type === "conflict-notice"), soon).toEqual([notice()]);
  const second = await r.connect();
  await expect.poll(() => second.lines.filter((l) => l.type === "conflict-notice"), soon).toEqual([notice()]);
  const [answer] = await r.say({ type: "conflict", source: "codex", session: "s1", cwd: "", request: { do: "shown", server: about.server, id: "cf-1", revision: 3 } });
  expect(answer).toMatchObject({ type: "answer" });
  expect(asked).toEqual([{ do: "shown", server: about.server, id: "cf-1", revision: 3 }]);
  const third = await r.connect();
  await expect.poll(() => third.lines.some((l) => l.type === "status"), soon).toBe(true);
  expect(third.lines.some((l) => l.type === "conflict-notice")).toBe(false);
});

test("while two agents settle a file with agree_on_conflict its session is known to, and conflict_resolved about it is no news for the person", async () => {
  const { r, files, lines, repo } = await working();
  files.push({ path: path.join(repo, "cart.ts"), with: "Sam" });
  expect((await r.codex.about("s1")).conflictFiles).toEqual(files);
  const sub = by("s1", repo, { thread: "t2", start: Date.now() - 30_000 });
  const reported = (file: string, who = "Sam") => sub.done("mcp__isoplan__conflict_resolved", "", `call-${file}-${who}`, { title: "Cart total", severity: "low", summary: "Kept both.", with: who, file });
  for (const event of [reported("cart.ts"), reported("cart.ts", "Alex"), reported("other.ts")]) await r.event(event);
  await expect.poll(() => lines.filter((l) => l.type === "conflict-settled").map((l) => l.report as { file: string; with: string }).map(({ file, with: who }) => [file, who]), soon).toEqual([["cart.ts", "Alex"], ["other.ts", "Sam"]]);
});
