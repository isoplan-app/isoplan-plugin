// Ending a multiplayer session while the office can't be reached, with the real sessions, requests and
// outbox of one runner, and of the next one after it stopped; only the links to the office are stand-ins.

import fs from "node:fs";
import path from "node:path";
import type { MultiplayerAnswerMessage, MultiplayerFact } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import { afterEach, expect, test } from "vitest";
import type { SessionConversation } from "../data-layer/claude-code.js";
import { tempRoot } from "../data-layer/fixture.js";
import type { DataLayerLine } from "../lines.js";
import { createOutbox } from "../runner/outbox.js";
import { END_NOT_KEPT, ENDS_ONCE_REACHED } from "./answer-text.js";
import { createEnds, OVER_ALREADY } from "./ends.js";
import { createSessionsMultiplayer, type SendMultiplayer } from "./in-sessions.js";
import { createMultiplayerRequests, type Exchange } from "./send.js";

const SERVER = "ws://a";
const fact: MultiplayerFact = { id: "mp-1", role: "owner", other: "Sam", state: "live", listening: true, liveSeconds: 3600 };
const talk = (said: SessionConversation["said"]): SessionConversation => ({ said, missingUntil: null, turnOpen: false, working: false });
const words = (id: string, at: number) => ({ id, from: "owner" as const, at: new Date(at).toISOString(), text: `words ${id}` });

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

type Answer = MultiplayerAnswerMessage | { why: string; offline?: true; stale?: true };
const down: Answer = { why: "no route", offline: true };
const answered = (more: Partial<MultiplayerAnswerMessage>): Answer => ({ type: "multiplayer-answer", v: 1, key: "k", ok: false, ...more });

/** One run of the runner; `file` is what it leaves for the next. */
async function run(file: string, answer: () => Answer, retryMs = 20, source: Source = "claude-code") {
  const lines: DataLayerLine[] = [];
  const log: string[] = [];
  const asked: Exchange[] = [];
  const outbox = createOutbox({ hooked: () => ({ send: (l) => void lines.push(l) }), log: (t) => void log.push(t), retryMs });
  stops.push(outbox.stop);
  const sessions = createSessionsMultiplayer({ heardDir: path.join(tempRoot(), "heard"), recorded: () => [SERVER], joined: () => {}, watch: () => ({ turnEnded() {}, taken() {}, check: async () => null }), live: () => {}, log: (t) => void log.push(t) });
  const exchange = async (e: Exchange) => (asked.push(e), answer());
  const ends = createEnds({ file, appDir: "", outbox, sessions, exchange, log: (t) => void log.push(t) });
  await ends.resume();
  const requests = createMultiplayerRequests({ appDir: "", scan: async () => null, outbox, sessions, ends, invitations: { answer: () => ({ text: "" }) }, sourceOf: () => source, exchange });
  const end = (key = "k") => requests({ type: "multiplayer", v: 1, token: "t", session: "s1", cwd: "C:/w", request: { do: "end", server: SERVER, key, personKey: "p", multiplayer: "mp-1" } }, true);
  const part = sessions.forSession("s1", () => {}, source);
  /** The session's link to the office opens, and the office says how it stands. */
  const connects = (sessionsNow: MultiplayerFact[]) => {
    const sent: Parameters<SendMultiplayer>[0][] = [];
    const send: SendMultiplayer = (m) => (sent.push(m), true);
    part.took({ server: SERVER }, { type: "multiplayer-state", v: 1, sessions: sessionsNow }, send);
    return { sent, send };
  };
  return { lines, log, asked, outbox, sessions, ends, part, end, connects };
}
const until = async (check: () => boolean) => {
  for (let i = 0; !check(); i++) {
    if (i > 300) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const kept = (file: string) => (JSON.parse(fs.readFileSync(file, "utf8")) as { ends: { key: string }[] }).ends;
const othersOf = (file: string) => path.join(path.dirname(file), "multiplayer-held-ends-other-agents.json");
const place = () => path.join(tempRoot(), "runner", "multiplayer-held-ends.json");

test("the session's own link is back before the held end goes: nothing typed since is passed on", async () => {
  let up = false;
  const { part, end, connects, outbox } = await run(place(), () => (up ? answered({ ok: true }) : down), 60_000);
  const first = words("a", Date.now() - 5000);
  const before = connects([fact]);
  await part.passed(talk([first]), []);
  part.closed(SERVER, before.send);
  expect(await end()).toEqual({ text: ENDS_ONCE_REACHED, held: true });
  up = true;
  const after = connects([{ ...fact, passOn: { from: first.at } }]);
  await part.passed(talk([first, words("b", Date.now())]), []);
  expect(after.sent).toEqual([]);
  expect(outbox.held()).toBe(1);
});

test("an end the office wasn't told of survives a restart: on disk before its person is told, sent again under its key, and nothing passed on meanwhile", async () => {
  const file = place();
  const first = await run(file, () => down, 60_000);
  first.connects([fact]);
  expect(await first.end()).toEqual({ text: ENDS_ONCE_REACHED, held: true });
  expect(kept(file)).toMatchObject([{ session: "s1", server: SERVER, multiplayer: "mp-1", key: "k" }]);
  first.outbox.stop();

  let answer = down as Answer;
  const next = await run(file, () => answer);
  // The office is back and its state comes over the session's link first, asking for what was missed.
  const link = next.connects([{ ...fact, passOn: {} }]);
  const typed = words("b", Date.now());
  await next.part.passed(talk([typed]), []);
  await until(() => next.asked.length > 1);
  expect(link.sent).toEqual([]);
  expect(new Set(next.asked.map((e) => e.key))).toEqual(new Set(["k"]));
  // The copy of the office's list is too old after a while without it: that is no answer of the office's.
  answer = { why: "Can't tell which repos it takes.", stale: true };
  const so = next.asked.length;
  await until(() => next.asked.length > so + 1);
  expect(next.outbox.held()).toBe(1);
  answer = answered({ ok: true, multiplayer: { ...fact, state: "ended", listening: false } });
  await until(() => next.outbox.held() === 0);
  expect(kept(file)).toEqual([]);
  await next.part.passed(talk([typed, words("c", Date.now())]), []);
  expect([link.sent, next.lines]).toEqual([[], []]);
});

test("once held, only the office's own answer lets go of an end: a link refused for the computer's pairing leaves it held, and nothing is passed on", async () => {
  const file = place();
  let answer = down as Answer;
  const { lines, part, end, connects, outbox, asked } = await run(file, () => answer);
  expect(await end()).toEqual({ text: ENDS_ONCE_REACHED, held: true });
  answer = { why: "not paired" };
  const so = asked.length;
  await until(() => asked.length > so + 1);
  const link = connects([{ ...fact, passOn: {} }]);
  await part.passed(talk([words("a", Date.now())]), []);
  expect([outbox.held(), kept(file).length, link.sent, lines]).toEqual([1, 1, [], []]);
  answer = answered({ ok: true });
  await until(() => outbox.held() === 0);
  expect([kept(file), lines]).toEqual([[], []]);
});

test("one that had ended by then is done; any other refusal after a restart is told to its person, and it is passed on again", async () => {
  for (const [code, told] of [[OVER_ALREADY, 0], ["not-yours", 1]] as const) {
    const file = place();
    const first = await run(file, () => down, 60_000);
    await first.end();
    first.outbox.stop();
    const next = await run(file, () => answered({ code, instead: "This session isn't part of it." }));
    await until(() => next.outbox.held() === 0);
    expect(kept(file)).toEqual([]);
    expect(next.lines).toHaveLength(told);
    if (told) expect(next.lines[0]).toMatchObject({ type: "held-ended", what: "end of the multiplayer session", multiplayer: "mp-1", forPerson: true, text: expect.stringMatching(/hasn't ended.*isn't part of it/) });
    const link = next.connects([{ ...fact, passOn: {} }]);
    await next.part.passed(talk([words("a", Date.now())]), []);
    expect(link.sent).toHaveLength(told);
  }
});

test("an end that can't be written down is said to need ending on the floor, and still holds while the runner runs", async () => {
  // A file where the folder should be.
  const root = tempRoot();
  fs.writeFileSync(path.join(root, "runner"), "");
  const { end, connects, part, outbox } = await run(path.join(root, "runner", "multiplayer-held-ends.json"), () => down, 60_000);
  expect(await end()).toEqual({ text: END_NOT_KEPT, failed: true });
  expect(END_NOT_KEPT).toContain("End it on the Isoplan floor.");
  const link = connects([{ ...fact, passOn: {} }]);
  await part.passed(talk([words("a", Date.now())]), []);
  expect(link.sent).toEqual([]);
  expect(outbox.held()).toBe(1);
});

test("an end the office takes at once leaves nothing behind, and its words are the hooks module's, which knows what it ended", async () => {
  const file = place();
  const { end } = await run(file, () => answered({ ok: true, multiplayer: { ...fact, state: "ended" } }));
  expect(await end()).toEqual({ text: "" });
  expect(fs.existsSync(file)).toBe(false);
});

test("one of a Codex session is kept in a file that an Isoplan from before Codex doesn't read, which would forget it, and is sent again as Codex's", async () => {
  const file = place();
  const first = await run(file, () => down, 60_000, "codex");
  expect(await first.end()).toEqual({ text: ENDS_ONCE_REACHED, held: true });
  expect([fs.existsSync(file), kept(othersOf(file))]).toMatchObject([false, [{ key: "k", source: "codex" }]]);
  first.outbox.stop();
  // Claude Code's own are where they were, beside it.
  const claudes = await run(file, () => down, 60_000);
  await claudes.end("k2");
  expect([kept(file).map(({ key }) => key), kept(othersOf(file)).map(({ key }) => key)]).toEqual([["k2"], ["k"]]);
  claudes.outbox.stop();
  const next = await run(file, () => answered({ ok: true }), 20, "codex");
  await until(() => next.outbox.held() === 0);
  expect(next.asked.map(({ key, source }) => [key, source ?? "claude-code"]).sort()).toEqual([["k", "codex"], ["k2", "claude-code"]]);
  expect([kept(file), kept(othersOf(file))]).toEqual([[], []]);
});

test("the end of a join that its person gave up on is no news to them, whatever the office says of it, also after a restart; and nothing is passed on for it", async () => {
  const notJoined = () => answered({ ok: false, code: "not-yours", instead: "It isn't yours." });
  const file = place();
  const about = { source: "codex" as const, session: "s1", cwd: "C:/w", server: SERVER, multiplayer: "mp-1", joining: true as const };
  const at = await run(file, notJoined, 20, "codex");
  expect(await at.ends.end({ ...about, key: "k" })).toEqual({ text: "" });
  expect(at.sessions.isEnding("s1", SERVER, "mp-1")).toBe(true);

  const away = await run(file, () => down, 60_000, "codex");
  await away.ends.end({ ...about, key: "k2" });
  away.outbox.stop();
  const next = await run(file, notJoined, 20, "codex");
  await until(() => next.outbox.held() === 0);
  expect(next.lines).toEqual([]);
  expect(kept(othersOf(file))).toEqual([]);
});
