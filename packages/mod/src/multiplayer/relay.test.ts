import { MAX_MULTIPLAYER_SAID, MAX_MULTIPLAYER_SAID_LENGTH, MAX_MULTIPLAYER_SAID_TOTAL, MultiplayerSaidMessageSchema, MultiplayerStateMessageSchema, type MultiplayerFact, type MultiplayerSaidMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { SessionConversation } from "../data-layer/claude-code.js";
import type { Spoken } from "./conversation.js";
import { createRelay } from "./relay.js";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const say = (id: string, seconds: number, text = id): Spoken => ({ id, from: "agent", at: ago(seconds), text });
const talk = (said: Spoken[], more: Partial<SessionConversation> = {}): SessionConversation => ({ said, missingUntil: null, turnOpen: true, working: true, ...more });
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "owner", other: "Sam", state: "live", listening: true, liveSeconds: 100, ...more });
const state = (...sessions: MultiplayerFact[]) => ({ type: "multiplayer-state" as const, v: 1 as const, sessions });

function relayed() {
  const sent: MultiplayerSaidMessage[] = [];
  const link = { up: true };
  const relay = createRelay({ now: () => NOW, send: (m) => link.up && (MultiplayerSaidMessageSchema.parse(m), sent.push(m), true) });
  return { sent, link, relay, ids: () => sent.flatMap((m) => m.said.map((s) => s.id)) };
}

test("nothing goes unless the state says this is the owner's session, live, with the colleague's listening, and it stops with the first state that doesn't", () => {
  for (const no of [fact({ role: "colleague" }), fact({ state: "invited" }), fact({ state: "ended" }), fact({ listening: false })]) {
    const { relay, sent } = relayed();
    relay.pass(talk([say("a", 1)]), []);
    relay.state(state(no));
    relay.pass(talk([say("a", 1)]), []);
    expect(sent).toEqual([]);
    relay.state(state(fact({ passOn: {} })));
    relay.pass(talk([say("a", 1)]), []);
    expect(sent).toHaveLength(1);
    relay.state(state(no));
    relay.pass(talk([say("a", 1), say("b", 0)]), []);
    expect(sent).toHaveLength(1);
  }
});

test("never anything from before it went live, even when asked to pass on from earlier", () => {
  for (const passOn of [{}, { from: ago(500) }]) {
    const { relay, ids } = relayed();
    relay.state(state(fact({ passOn })));
    relay.pass(talk([say("before", 101), say("after", 99)]), []);
    expect(ids()).toEqual(["after"]);
  }
});

test("a computer whose app restarted since still passes on what was said in the first second, as the office's message states it", () => {
  const { relay, ids } = relayed();
  relay.state(MultiplayerStateMessageSchema.parse(state(fact({ liveSeconds: 100.8, passOn: {} }))));
  relay.pass(talk([say("before", 101), say("first", 100.5), say("after", 99)]), []);
  expect(ids()).toEqual(["first", "after"]);
});

test("passed on again from the last one the colleague has, then each new one once; asked again, again from there", () => {
  const { relay, ids, sent } = relayed();
  const said = [say("a", 90), say("b", 80), say("c", 70)];
  relay.state(state(fact({ passOn: { from: ago(80) } })));
  relay.pass(talk(said), []);
  relay.pass(talk(said), []);
  relay.state(state(fact())); // another state, with nothing asked for
  relay.pass(talk([...said, say("d", 1)]), []);
  expect(ids()).toEqual(["c", "d"]);
  expect(sent.some((m) => m.missed)).toBe(false);
  relay.state(state(fact({ passOn: { from: ago(90) } })));
  relay.pass(talk([...said, say("d", 1)]), []);
  expect(ids()).toEqual(["c", "d", "b", "c", "d"]);
});

test("the end of a turn is said once, after its last message, and also when the turn said nothing more", () => {
  const { relay, sent } = relayed();
  relay.state(state(fact({ passOn: {} })));
  relay.pass(talk([], { turnOpen: false }), []);
  expect(sent).toEqual([]);
  relay.pass(talk([say("a", 5)]), []);
  expect(sent.at(-1)!.turnEnded).toBeUndefined();
  relay.pass(talk([say("a", 5)], { turnOpen: false }), []);
  relay.pass(talk([say("a", 5)], { turnOpen: false }), []);
  expect(sent.map((m) => [m.said.length, m.turnEnded])).toEqual([[1, undefined], [0, true]]);
  relay.pass(talk([say("a", 5), say("b", 1)], { turnOpen: false }), []);
  expect(sent.at(-1)).toMatchObject({ said: [{ id: "b" }], turnEnded: true });
});

test("a message is checked whole before it is cut, one that matches goes with no text, and all do while the patterns can't be read", () => {
  const secret = [{ name: "s", regex: /SECRET/ }];
  const { relay, sent } = relayed();
  relay.state(state(fact({ passOn: {} })));
  const long = "x".repeat(MAX_MULTIPLAYER_SAID_LENGTH - 1) + "\u{1F600}" + "y".repeat(50);
  relay.pass(talk([say("hidden", 9, "y".repeat(MAX_MULTIPLAYER_SAID_LENGTH) + "SECRET"), say("long", 8, long), say("ok", 7)]), secret);
  expect(sent[0]!.said[0]).toEqual({ id: "hidden", from: "agent", at: ago(9), withheld: true });
  expect(sent[0]!.said[1]).toMatchObject({ cut: true, text: "x".repeat(MAX_MULTIPLAYER_SAID_LENGTH - 1) });
  expect(sent[0]!.said[2]).toMatchObject({ text: "ok" });
  relay.pass(talk([say("later", 1)]), null);
  expect(sent[1]!.said).toEqual([{ id: "later", from: "agent", at: ago(1), withheld: true }]);
});

test("batches hold no more than the protocol takes, in order, the end of the turn on the last", () => {
  const { relay, sent, ids } = relayed();
  relay.state(state(fact({ passOn: {} })));
  const said = [...Array.from({ length: 60 }, (_, i) => say(`s${i}`, 90 - i / 10)), ...Array.from({ length: 20 }, (_, i) => say(`b${i}`, 80 - i, "z".repeat(MAX_MULTIPLAYER_SAID_LENGTH)))];
  relay.pass(talk(said, { turnOpen: false }), []);
  expect(ids()).toEqual(said.map((s) => s.id));
  for (const m of sent) {
    expect(m.said.length).toBeLessThanOrEqual(MAX_MULTIPLAYER_SAID);
    expect(m.said.reduce((c, s) => c + s.text!.length, 0)).toBeLessThanOrEqual(MAX_MULTIPLAYER_SAID_TOTAL);
  }
  expect(sent.map((m) => !!m.turnEnded)).toEqual(sent.map((_, i) => i === sent.length - 1));
});

test("says some were missed when memory doesn't reach back to where it should begin, or moved on past what it last saw; not otherwise", () => {
  const begin = (passOn: object, missingUntil: number | null) => {
    const { relay, sent } = relayed();
    relay.state(state(fact({ passOn })));
    relay.pass(talk([say("a", 10)], { missingUntil }), []);
    return !!sent[0]!.missed;
  };
  expect(begin({}, null)).toBe(false);
  expect(begin({}, NOW - 200_000)).toBe(false);
  expect(begin({}, NOW - 50_000)).toBe(true);
  expect(begin({ from: ago(50) }, NOW - 50_000)).toBe(false);
  expect(begin({ from: ago(50) }, NOW - 40_000)).toBe(true);

  const { relay, sent } = relayed();
  relay.state(state(fact({ passOn: {} })));
  relay.pass(talk([say("a", 10), say("b", 9)]), []);
  relay.pass(talk([say("b", 9), say("c", 8)], { missingUntil: NOW - 10_000 }), []);
  relay.pass(talk([say("y", 2), say("z", 1)], { missingUntil: NOW - 3000 }), []);
  expect(sent.map((m) => !!m.missed)).toEqual([false, false, true]);
});

test("what didn't go because the link was down isn't taken for sent", () => {
  const { relay, link, ids } = relayed();
  relay.state(state(fact({ passOn: {} })));
  link.up = false;
  relay.pass(talk([say("a", 5)]), []);
  link.up = true;
  relay.pass(talk([say("a", 5)]), []);
  expect(ids()).toEqual(["a"]);
});

test("where to begin is looked for once the conversation was read, and what a coding agent told by itself before that goes at once", () => {
  const { relay, sent, ids } = relayed();
  relay.state(state(fact({ passOn: { from: ago(50) } })));
  relay.pass(talk([], { turnOpen: false, isRead: false }), []);
  expect(sent).toEqual([]);
  relay.pass(talk([say("now", 1)], { isRead: false }), []);
  expect(ids()).toEqual(["now"]);
  relay.pass(talk([say("had", 90), say("had too", 50), say("new", 30), say("now", 1)]), []);
  expect(ids()).toEqual(["now", "new"]);
});
