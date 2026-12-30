// The sessions of one computer between their offices and their hooks modules, with the real relay and
// what-was-heard store; the quiet check is a stand-in (watch.test.ts has the real one).

import fs from "node:fs";
import path from "node:path";
import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import { expect, test, vi } from "vitest";
import type { SessionConversation } from "../data-layer/claude-code.js";
import { tempRoot } from "../data-layer/fixture.js";
import { createSessionsMultiplayer, type SendMultiplayer } from "./in-sessions.js";
import type { MultiplayerHeardLine, MultiplayerLine } from "./lines.js";
import type { Watch } from "./watch.js";

const at = (s: number) => new Date(Date.parse("2026-12-25T12:00:00Z") + s * 1000).toISOString();
const OFFICE = { server: "ws://o", label: "Office" };
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true, liveSeconds: 0, ...more });
const state = (...sessions: MultiplayerFact[]) => ({ type: "multiplayer-state" as const, v: 1 as const, sessions });
const heard = (n: number, more = {}) => ({ type: "multiplayer-heard" as const, v: 1 as const, multiplayer: "mp-1", said: [{ id: `s${n}`, from: "agent" as const, at: at(n), text: `t${n}` }], ...more });
const talk = (said: SessionConversation["said"] = []): SessionConversation => ({ said, missingUntil: null, turnOpen: false, working: false });

const until = async (check: () => boolean) => {
  for (let i = 0; !check(); i++) {
    if (i > 300) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

function open(check: Watch["check"] = async () => null, { heardDir = path.join(tempRoot(), "heard"), recorded = [] as string[] } = {}) {
  const joined: [string, string][] = [];
  const live: [string, boolean][] = [];
  const events: string[] = [];
  const colleagues: unknown[] = [];
  const hub = createSessionsMultiplayer({ heardDir, watch: () => ({ turnEnded: () => void events.push("turn ended"), taken: () => void events.push("taken"), check }), live: (...a) => void live.push(a), recorded: () => recorded, joined: (...a) => void joined.push(a), isColleagues: (...a) => void colleagues.push(a), log: () => {}, waitMs: 300 });
  const connect = (id = "s1", source?: Source) => {
    const lines: MultiplayerLine[] = [];
    return { lines, part: hub.forSession(id, (l) => void lines.push(l), source) };
  };
  const link = () => {
    const sent: Parameters<SendMultiplayer>[0][] = [];
    const send: SendMultiplayer = (m) => (sent.push(m), true);
    return { sent, send };
  };
  return { hub, heardDir, live, joined, colleagues, events, connect, link };
}
const heardLines = (lines: MultiplayerLine[]) => lines.filter((l): l is MultiplayerHeardLine => l.type === "multiplayer-heard");

test("an office's state and points reach the hooks module with the office they came from, and whether the session is in a live one is told", () => {
  const { connect, link, live } = open();
  const { lines, part } = connect();
  const { send } = link();
  const point = { id: "p-1", at: at(1) } as MultiplayerPoint;
  part.took(OFFICE, state(fact()), send);
  part.took(OFFICE, { type: "multiplayer-point", v: 1, point }, send);
  part.took({ server: "ws://other" }, state(), link().send);
  part.took(OFFICE, state(fact({ state: "ended" })), send);
  expect(lines).toMatchObject([{ type: "multiplayer-state", ...OFFICE }, { type: "multiplayer-point", server: OFFICE.server, point }, { type: "multiplayer-state", server: "ws://other", sessions: [] }, {}]);
  // The other office's empty state doesn't end this one's.
  expect(live).toEqual([["claude-code:s1", true], ["claude-code:s1", true], ["claude-code:s1", false]]);
});

test("the owner's words go only to the office whose multiplayer session it is, and nothing goes on a link before that office's state on it", async () => {
  const { connect, link } = open();
  const { part } = connect();
  const [mine, other, again] = [link(), link(), link()];
  const now = [{ id: "a", from: "owner" as const, at: new Date().toISOString(), text: "hi" }];
  const later = { ...now[0]!, id: "b", at: new Date(Date.now() + 5).toISOString() };
  part.took(OFFICE, state(fact({ role: "owner", liveSeconds: 60, passOn: {} })), mine.send);
  part.took({ server: "ws://other" }, state(), other.send);
  await part.passed(talk(now), []);
  expect(mine.sent).toMatchObject([{ type: "multiplayer-said", said: [{ id: "a" }], turnEnded: true }]);
  part.closed(OFFICE.server, mine.send);
  await part.passed(talk([...now, later]), []);
  expect([mine.sent.length, other.sent.length, again.sent.length]).toEqual([1, 0, 0]);
  part.took(OFFICE, state(fact({ role: "owner", liveSeconds: 60, passOn: { from: now[0]!.at } })), again.send);
  // An old link's close, late, doesn't touch the new one.
  part.closed(OFFICE.server, mine.send);
  await part.passed(talk([...now, later]), []);
  expect(again.sent).toHaveLength(1);
});

test("a session waits for an office from its hooks module's connecting until the office's state on an open link, and not once that module is gone", () => {
  const { hub, connect, link } = open();
  const waits = (server = OFFICE.server) => hub.awaitsOffice("s1", server);
  expect(waits()).toBe(false);
  const { part } = connect();
  const { send } = link();
  expect(waits()).toBe(true);
  part.took(OFFICE, state(), send);
  expect([waits(), waits("ws://other")]).toEqual([false, true]);
  part.closed(OFFICE.server, send);
  expect(waits()).toBe(true);
  hub.ending("s1", OFFICE.server, "mp-1", true); // still known here, for an end that is held
  part.ended();
  expect(waits()).toBe(false);
});

test("joined in two offices at the same moment, the owner's words go to neither: each colleague's would reach the other", async () => {
  const recorded: string[] = [];
  const { connect, link } = open(undefined, { recorded });
  const { part } = connect();
  const [first, second] = [link(), link()];
  const said = (id: string) => ({ id, from: "agent" as const, at: new Date().toISOString(), text: id });
  const owners = state(fact({ role: "owner", liveSeconds: 60 }));
  part.took(OFFICE, owners, first.send);
  recorded.push(OFFICE.server);
  await part.passed(talk([said("a")]), []);
  expect(first.sent).toHaveLength(1);
  part.took({ server: "ws://other" }, owners, second.send);
  recorded.push("ws://other");
  await part.passed(talk([said("a"), said("b")]), []);
  expect([first.sent.length, second.sent.length]).toEqual([1, 0]);
});

test("what a colleague's session heard outlives its hooks module and its link: the next module gets it, and the office is told what was taken once its link is back", async () => {
  const { connect, link, events } = open();
  const first = connect();
  const l1 = link();
  first.part.took(OFFICE, state(fact()), l1.send);
  first.part.took(OFFICE, heard(1, { turnEnded: true }), l1.send);
  first.part.took(OFFICE, heard(2), l1.send);
  await until(() => heardLines(first.lines).length > 0);
  expect(heardLines(first.lines).flatMap((l) => l.said.map((s) => s.id))).toEqual(["s1", "s2"]);
  first.part.ended();
  const second = connect();
  await until(() => heardLines(second.lines).length > 0);
  const [line] = heardLines(second.lines);
  expect(heardLines(second.lines)).toHaveLength(1);
  expect(line!.said.map((s) => s.id)).toEqual(["s1", "s2"]);
  fs.writeFileSync(line!.file, JSON.stringify({ until: "s2" }));
  await second.part.passed(talk(), []);
  const l2 = link();
  second.part.took(OFFICE, state(fact()), l2.send);
  expect(l2.sent).toEqual([{ type: "multiplayer-heard-taken", v: 1, multiplayer: "mp-1", until: at(2) }]);
  await second.part.passed(talk(), []);
  expect(l2.sent).toHaveLength(1);
  expect(events).toEqual(["turn ended", "taken"]);
});

test("nothing is heard by a session that isn't the colleague's in a live one, and what waited goes when it ends", async () => {
  const { connect, link } = open();
  for (const no of [fact({ role: "owner" }), fact({ state: "ended" }), fact({ id: "mp-2" })]) {
    const { lines, part } = connect(`x-${no.id}-${no.role}-${no.state}`);
    const { send } = link();
    await new Promise((r) => setTimeout(r, 50));
    part.took(OFFICE, state(no), send);
    part.took(OFFICE, heard(1), send);
    expect(heardLines(lines)).toEqual([]);
  }
  const { part } = connect("s9");
  await new Promise((r) => setTimeout(r, 50));
  part.took(OFFICE, state(fact()), link().send);
  part.took(OFFICE, heard(1), link().send);
  part.took(OFFICE, state(fact({ state: "ended" })), link().send);
  part.ended();
  const later = connect("s9");
  await new Promise((r) => setTimeout(r, 50));
  expect(heardLines(later.lines)).toEqual([]);
});

test("what the quiet check finds is told to the hooks module, but not once the multiplayer session has ended", async () => {
  let found!: (v: { id: string; text: string } | null) => void;
  const { connect, link } = open(() => new Promise((resolve) => (found = resolve)));
  const { lines, part } = connect();
  const { send } = link();
  part.took(OFFICE, state(fact()), send);
  part.took(OFFICE, heard(1), send);
  await part.passed(talk(), []);
  found({ id: "t-1", text: "Look." });
  await until(() => lines.some((l) => l.type === "multiplayer-tell"));
  expect(lines.find((l) => l.type === "multiplayer-tell")).toEqual({ type: "multiplayer-tell", server: OFFICE.server, multiplayer: "mp-1", id: "t-1", text: "Look." });
  await part.passed(talk(), []);
  part.took(OFFICE, state(fact({ state: "ended" })), send);
  found({ id: "t-2", text: "Late." });
  await new Promise((r) => setTimeout(r, 30));
  expect(lines.filter((l) => l.type === "multiplayer-tell")).toHaveLength(1);
});

test("once the colleague asked to end it, nothing more they heard goes to their agent, nor what the quiet check finds in it, a hooks module that connects later included; all of it does once the office refused the end", async () => {
  const checks: ((v: { id: string; text: string } | null) => void)[] = [];
  const { hub, connect, link } = open(() => new Promise((resolve) => checks.push(resolve)));
  const { lines, part } = connect();
  const { send } = link();
  const ids = (all: MultiplayerLine[]) => heardLines(all).flatMap((l) => l.said.map((s) => s.id));
  part.took(OFFICE, state(fact()), send);
  part.took(OFFICE, heard(1), send);
  await until(() => heardLines(lines).length > 0);
  await part.passed(talk(), []);
  expect(checks).toHaveLength(1);
  hub.ending("s1", OFFICE.server, "mp-1", true);
  part.took(OFFICE, heard(2), send);
  // One that was under way.
  checks[0]!({ id: "t-1", text: "Look." });
  await part.passed(talk(), []);
  await new Promise((r) => setTimeout(r, 30));
  expect([ids(lines), checks.length, lines.filter((l) => l.type === "multiplayer-tell")]).toEqual([["s1"], 1, []]);
  part.ended();
  const second = connect();
  second.part.took(OFFICE, state(fact()), send);
  second.part.took(OFFICE, heard(3), send);
  await second.part.passed(talk(), []);
  await new Promise((r) => setTimeout(r, 30));
  expect(ids(second.lines)).toEqual([]);
  hub.ending("s1", OFFICE.server, "mp-1", false);
  await until(() => heardLines(second.lines).length > 0);
  expect(ids(second.lines)).toEqual(["s1", "s2", "s3"]);
  // Asked to end before the first of it came.
  const early = connect("s2");
  hub.ending("s2", OFFICE.server, "mp-1", true);
  early.part.took(OFFICE, state(fact()), send);
  early.part.took(OFFICE, heard(1), send);
  await new Promise((r) => setTimeout(r, 60));
  expect(ids(early.lines)).toEqual([]);
  hub.ending("s2", OFFICE.server, "mp-1", false);
  await until(() => heardLines(early.lines).length > 0);
  expect(ids(early.lines)).toEqual(["s1"]);
});

test("the owner's words count once their line is read, even a moment after the agent used them; a point this computer never had can't be checked", async () => {
  const { hub, connect, link } = open();
  const { part } = connect();
  part.took(OFFICE, { type: "multiplayer-point", v: 1, point: { id: "p-1", at: at(0) } as MultiplayerPoint }, link().send);
  await part.passed(talk(), []);
  const asked = hub.ownerSaid("s1", OFFICE.server, "p-1", "keep it");
  await part.passed(talk([{ id: "a", from: "owner", at: at(5), text: "Keep it." }]), []);
  expect(await asked).toBe(true);
  expect(await hub.ownerSaid("s1", OFFICE.server, "p-1", "drop it")).toBe(false);
  expect(await hub.ownerSaid("s1", OFFICE.server, "p-9", "keep it")).toBeNull();
  expect(await hub.ownerSaid("nobody", OFFICE.server, "p-1", "keep it")).toBeNull();
});

test("what the owner said is dated by this computer's clock, so an office's that is ahead doesn't put their answer before the message; one sent again counts from when it first came", async () => {
  const { hub, connect, link } = open();
  const { part } = connect();
  const { send } = link();
  const ahead = { type: "multiplayer-point" as const, v: 1 as const, point: { id: "p-1", at: new Date(Date.now() + 5 * 60000).toISOString() } as MultiplayerPoint };
  part.took(OFFICE, ahead, send);
  const came = Date.now();
  await part.passed(talk([{ id: "a", from: "owner", at: new Date(came).toISOString(), text: "Keep it." }, { id: "b", from: "owner", at: new Date(came - 10 * 60000).toISOString(), text: "Drop it." }]), []);
  expect(await hub.ownerSaid("s1", OFFICE.server, "p-1", "keep it")).toBe(true);
  // Said before it came, it answers something else.
  expect(await hub.ownerSaid("s1", OFFICE.server, "p-1", "drop it")).toBe(false);
  vi.useFakeTimers({ toFake: ["Date"], now: came + 60 * 60000 });
  try {
    part.took(OFFICE, ahead, send);
  } finally {
    vi.useRealTimers();
  }
  expect(await hub.ownerSaid("s1", OFFICE.server, "p-1", "keep it")).toBe(true);
});

test("a session has a folder only once it hears something, and what an earlier run of the runner left goes as this one starts", async () => {
  const heardDir = path.join(tempRoot(), "heard");
  fs.mkdirSync(path.join(heardDir, "long-gone"), { recursive: true });
  const { connect, link } = open(undefined, { heardDir });
  const { lines, part } = connect();
  const { send } = link();
  part.took(OFFICE, state(fact()), send);
  await part.passed(talk(), []);
  await until(() => !fs.existsSync(heardDir));
  await new Promise((r) => setTimeout(r, 50));
  expect(fs.existsSync(heardDir)).toBe(false);
  part.took(OFFICE, heard(1), send);
  await until(() => heardLines(lines).length > 0);
  expect(fs.readdirSync(heardDir)).toEqual(["s1"]);
  // The hooks module can write there at once.
  fs.writeFileSync(heardLines(lines)[0]!.file, JSON.stringify({ until: "s1" }));
});

test("a session counts as open while it is in a live one, and after a restart until each office it is on record with has said how it stands", () => {
  const plain = open().connect().part;
  const { send } = open().link();
  expect(plain.isOpen([OFFICE.server])).toBe(false);
  plain.took(OFFICE, state(fact()), send);
  expect(plain.isOpen([OFFICE.server])).toBe(true);
  // Its link going says nothing of that.
  plain.closed(OFFICE.server, send);
  expect(plain.isOpen([OFFICE.server])).toBe(true);
  // An office it isn't reported to any more, its repo taken out say, never says that it ended.
  expect(plain.isOpen(["ws://other"])).toBe(false);
  expect(plain.isOpen([])).toBe(false);
  plain.took(OFFICE, state(fact({ state: "ended" })), send);
  expect(plain.isOpen([OFFICE.server])).toBe(false);

  const { part } = open(undefined, { recorded: [OFFICE.server] }).connect();
  // An office that takes nothing of it any more has nothing to say.
  expect(part.isOpen(["ws://other"])).toBe(false);
  expect(part.isOpen([OFFICE.server])).toBe(true);
  part.took({ server: "ws://other" }, state(), send);
  expect(part.isOpen([OFFICE.server])).toBe(true);
  part.took(OFFICE, state(), send);
  expect(part.isOpen([OFFICE.server])).toBe(false);
});

test("only an owner's session in a live one is told as joined by a colleague, with the office that says so", () => {
  const { connect, link, joined } = open();
  const { part } = connect();
  const { send } = link();
  for (const f of [fact(), fact({ role: "owner", state: "invited" }), fact({ role: "owner", state: "ended" })]) part.took(OFFICE, state(f), send);
  expect(joined).toEqual([]);
  part.took(OFFICE, state(fact({ role: "owner" })), send);
  expect(joined).toEqual([["s1", OFFICE.server]]);
});

test("once its person asked to end it, nothing more is passed on, on a link that opens again included, until the office refuses the end; another multiplayer session is passed on as ever", async () => {
  const { hub, connect, link } = open();
  const { part } = connect();
  const owner = (more: Partial<MultiplayerFact> = {}) => fact({ role: "owner", other: "Sam", liveSeconds: 1e9, passOn: {}, ...more });
  const said = (...ids: string[]) => talk(ids.map((id, i) => ({ id, from: "owner" as const, at: at(i), text: id })));
  const ids = (l: ReturnType<typeof link>) => l.sent.flatMap((m) => (m.type === "multiplayer-said" ? m.said.map((x) => x.id) : []));
  const first = link();
  part.took(OFFICE, state(owner()), first.send);
  await part.passed(said("a"), []);
  hub.ending("s1", OFFICE.server, "mp-1", true);
  await part.passed(said("a", "b"), []);
  expect(ids(first)).toEqual(["a"]);
  // The link drops and opens again before the office was told.
  part.closed(OFFICE.server, first.send);
  const second = link();
  part.took(OFFICE, state(owner({ passOn: { from: at(0) } })), second.send);
  await part.passed(said("a", "b", "c"), []);
  expect(ids(second)).toEqual([]);
  hub.ending("s1", OFFICE.server, "mp-1", false);
  await part.passed(said("a", "b", "c"), []);
  expect(ids(second)).toEqual(["b", "c"]);
  hub.ending("s1", OFFICE.server, "mp-1", true);
  part.took(OFFICE, state(owner({ state: "ended" })), second.send);
  part.took(OFFICE, state(owner({ id: "mp-2" })), second.send);
  await part.passed(said("a", "b", "c", "d"), []);
  expect(ids(second).at(-1)).toBe("d");
});

test("where this app gives the agent what was heard, the office is told as each message goes in, or once its link is back", () => {
  const { hub, connect, link, events } = open();
  const { part } = connect();
  const [first, second] = [link(), link()];
  part.took(OFFICE, state(fact()), first.send);
  part.took(OFFICE, heard(1), first.send);
  part.took(OFFICE, heard(2), first.send);
  hub.heardTaken("s1", OFFICE.server, "mp-1", "s1");
  expect(first.sent).toEqual([{ type: "multiplayer-heard-taken", v: 1, multiplayer: "mp-1", until: at(1) }]);
  expect(events).toContain("taken");
  part.closed(OFFICE.server, first.send);
  hub.heardTaken("s1", OFFICE.server, "mp-1", "s2");
  // Another multiplayer session, or none here.
  hub.heardTaken("s1", OFFICE.server, "mp-2", "s2");
  hub.heardTaken("s9", OFFICE.server, "mp-1", "s2");
  expect(second.sent).toEqual([]);
  part.took(OFFICE, state(fact()), second.send);
  expect(second.sent).toMatchObject([{ until: at(2) }]);
});

test("that a session is a colleague's, which only the office may still know of one that joined where it was open, is told as the office says so; not of one its person ends", () => {
  const { hub, connect, link, colleagues } = open();
  const { part } = connect("s1", "codex");
  const { send } = link();
  part.took(OFFICE, state(fact({ role: "owner" })), send);
  part.took(OFFICE, state(fact({ state: "ended" })), send);
  expect(colleagues).toEqual([]);
  part.took(OFFICE, state(fact()), send);
  expect(colleagues).toEqual([["s1", OFFICE.server, "Adam"]]);
  hub.ending("s1", OFFICE.server, "mp-1", true);
  part.took(OFFICE, state(fact()), send);
  // Isoplan opens Claude Code's itself, on record before it does.
  connect("s2").part.took(OFFICE, state(fact()), link().send);
  expect(colleagues).toHaveLength(1);
});
