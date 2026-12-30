// What the agent of an owner's Codex session is told, and when, with a stand-in for its notes: those go in
// as the test says (agent-notes.test.ts has when they really do).

import fs from "node:fs";
import path from "node:path";
import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { modDir } from "../../data-layer/fixture.js";
import type { DataLayerLine } from "../../lines.js";
import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { Told } from "../../pipe/pipe.js";
import type { NoteToAdd } from "../agent-notes.js";
import { createOwnerAgent } from "./owner-agent.js";

const server = "ws://o";
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "owner", other: "Adam", state: "live", listening: true, liveSeconds: 0, ...more });
const state = (...sessions: MultiplayerFact[]): DataLayerLine => ({ type: "multiplayer-state", v: 1, server, sessions });
const point = (more: Partial<MultiplayerPoint> = {}): MultiplayerPoint => ({ id: "mpp-1", multiplayer: "mp-1", kind: "blocker", from: "Adam", text: "Orders are locked after an hour.", reason: "See orders.ts", round: 1, revision: 1, state: "sent", at: "2026-12-29T12:00:00.000Z", ...more });
const came = (more: Partial<MultiplayerPoint> = {}): DataLayerLine => ({ type: "multiplayer-point", v: 1, server, point: point(more) });

function agent() {
  let now = 0;
  let turns = 0;
  const waiting = new Map<string, { note: NoteToAdd; had?: () => void }>();
  const told = new Set<string>();
  const shown: [string, number][] = [];
  const requests: MultiplayerRequest[] = [];
  const ending = new Set<string>();
  const log: string[] = [];
  let answer: () => Told = () => ({ text: "" });
  let turn = { id: null as string | null, open: false, failed: false, ended: [] as { id: string; at: number; by: "stop" | "interrupt" | "isoplan" }[] };
  const it = createOwnerAgent({
    notes: {
      add(note, had) {
        if (told.has(note.key!)) return had?.();
        waiting.set(note.key!, { note, ...(had && { had }) });
      },
      drop(isIt) {
        for (const key of [...waiting.keys()]) if (isIt(key)) waiting.delete(key);
      },
      startsSoon: () => [...waiting.values()].some(({ note }) => note.line !== null),
    },
    turn: () => turn,
    request: async (request) => (requests.push(request), answer()),
    shown: (_server, id, revision) => void shown.push([id, revision]),
    isEnding: (_server, id) => ending.has(id),
    prompt: async (file) => fs.readFileSync(path.join(modDir, file), "utf8"),
    log: (text) => void log.push(text),
    now: () => now,
  });
  it.passed();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const goesIn = () => {
    const all = [...waiting.values()];
    waiting.clear();
    for (const { note, had } of all) {
      told.add(note.key!);
      had?.();
    }
    return all.map(({ note }) => note.text);
  };
  return {
    it,
    shown,
    requests,
    ending,
    log,
    waiting: () => [...waiting.values()].map(({ note }) => note),
    lines: () => [...waiting.values()].map(({ note }) => note.line),
    goesIn,
    answers: (say: () => Told) => void (answer = say),
    async took(...lines: DataLayerLine[]) {
      for (const line of lines) it.took(line);
      await settle();
    },
    /** A turn runs, with the notes that wait in it, and ends so. */
    async turn(by: "stop" | "interrupt" | "isoplan" | "failed" = "stop", prompt = "go on") {
      const id = `t${++turns}`;
      it.prompted(id, prompt);
      const texts = goesIn();
      turn = by === "failed" ? { ...turn, id, open: true, failed: true } : { id, open: false, failed: false, ended: [...turn.ended, { id, at: turns, by }] };
      it.passed();
      await settle();
      return texts;
    },
    async after(ms: number) {
      now += ms;
      it.passed();
      await settle();
    },
  };
}
const MINUTE = 60_000;
const REMINDER = "Isoplan: Adam is still waiting for an answer. Your agent is giving it now.";

test("invited on the floor, the agent is asked for the brief once each time, also after an Esc, and no more once it is written", async () => {
  const a = agent();
  const writing = fact({ state: "writing", view: "is the limit right", briefAsked: "2026-12-29T12:01:00.000Z" });
  await a.took(state(writing), state(writing));
  expect(a.waiting()).toMatchObject([{ line: "Isoplan: your agent writes the short brief Adam starts from, then goes on.", holds: false, fromItsPerson: true, isNeverSaved: true }]);
  expect(a.waiting()[0]!.text).toMatch(/is the limit right[^]*multiplayer_write_brief/);
  expect(a.waiting()[0]!.text).not.toMatch(/ToolSearch|\{\{/);
  a.goesIn();
  await a.took(state(writing));
  expect(a.waiting()).toEqual([]);
  await a.took(state({ ...writing, briefAsked: "2026-12-29T12:02:00.000Z" }));
  expect(a.waiting()).toHaveLength(1);
  a.it.asked({ do: "write-brief", server, key: "k", multiplayer: "mp-1", title: "t", summary: "s", brief: "b" }, { text: "Adam is invited" });
  expect(a.waiting()).toEqual([]);
  await a.took(state({ ...writing, briefAsked: "2026-12-29T12:03:00.000Z" }), state(fact({ state: "invited" })));
  expect(a.waiting()).toEqual([]);
});

test("a message starts the agent with a plain line, with the message beside it, and its office hears once that is in", async () => {
  const a = agent();
  // It may come before the state it belongs to.
  await a.took(came(), state(fact()));
  const [note] = a.waiting();
  expect(note).toMatchObject({ line: "Isoplan: a message from Adam has come. Your agent is answering it now.", holds: false, isNeverSaved: true });
  expect(note!.key).not.toMatch(/locked/);
  expect(note!.text).toMatch(/sent you a message, written by their agent[^]*Orders are locked after an hour\.[^]*Check the reason now[^]*mpp-1/);
  expect(note!.text).not.toMatch(/ToolSearch/);
  // Sent again on a new connection, while it waits and after.
  await a.took(came());
  expect(a.shown).toEqual([]);
  a.goesIn();
  expect(a.shown).toEqual([["mpp-1", 1]]);
  await a.took(came());
  expect(a.waiting()).toEqual([]);
  expect(a.shown).toEqual([["mpp-1", 1], ["mpp-1", 1]]);
});

test("a colleague's side of one, and a message of another, are nothing of this part's", async () => {
  const a = agent();
  await a.took(state(fact({ role: "colleague" })), came(), came({ id: "mpp-2", multiplayer: "mp-9" }));
  await a.turn();
  expect(a.waiting()).toEqual([]);
  expect(a.shown).toEqual([]);
});

test("what the owner chose on the floor starts the agent, also after an Esc; what the agent did itself doesn't come back to it", async () => {
  const a = agent();
  await a.took(state(fact()), came({ kind: "different-approach" }));
  a.goesIn();
  await a.took(came({ kind: "different-approach", revision: 2, state: "waiting-for-owner", by: "agent" }));
  expect(a.waiting()).toEqual([]);
  await a.took(came({ kind: "different-approach", revision: 3, state: "used", by: "owner", choice: "Use a table" }));
  expect(a.waiting()).toMatchObject([{ line: "Isoplan: what to do about Adam's message is decided. Your agent is going on with it.", fromItsPerson: true, holds: false }]);
  expect(a.waiting()[0]!.text).toMatch(/Your person chose:\n> Use a table/);
  a.goesIn();
  await a.took(came({ id: "mpp-2", revision: 2, state: "used", by: "owner", ownerSaid: "the table" }));
  expect(a.waiting()).toEqual([]);
  expect(a.shown.map(([id, revision]) => `${id} ${revision}`)).toEqual(["mpp-1 1", "mpp-1 2", "mpp-1 3", "mpp-2 2"]);
});

test("one that waits for the owner already as the app starts is told quietly", async () => {
  const a = agent();
  await a.took(state(fact()), came({ state: "waiting-for-owner", revision: 2 }));
  expect(a.waiting()).toMatchObject([{ line: null }]);
  expect(a.waiting()[0]!.text).toMatch(/is waiting for your person/);
});

test("a message left without an outcome is reminded of at the end of the turn, a minute after a reminder at the soonest, twice, and then goes to the owner", async () => {
  const a = agent();
  await a.took(state(fact()), came());
  expect(await a.turn()).toHaveLength(1);
  expect(a.lines()).toEqual([REMINDER]);
  expect(a.waiting()[0]!.text).toMatch(/multiplayer_give_outcome[^]*mpp-1[^]*Orders are locked/);
  await a.turn("stop", REMINDER);
  expect(a.lines()).toEqual([]);
  await a.after(MINUTE - 1);
  expect(a.lines()).toEqual([]);
  await a.after(1);
  expect(a.lines()).toEqual([REMINDER]);
  expect(a.requests).toEqual([]);
  await a.turn("stop", REMINDER);
  expect(a.requests).toEqual([{ do: "give-outcome", server, key: "isoplan-not-answered-mpp-1-1", point: "mpp-1", outcome: "owner-chooses", words: expect.any(String) }]);
  expect(a.waiting()).toMatchObject([{ line: null, text: expect.stringMatching(/waiting for your person now/) }]);
  await a.after(10 * MINUTE);
  await a.turn();
  expect(a.requests).toHaveLength(1);
  expect(a.lines()).toEqual([]);
});

test("a question nobody answered is asked of the owner; an office that can't take that is tried again, a few times", async () => {
  const a = agent();
  await a.took(state(fact()), came({ kind: "question" }));
  await a.turn();
  await a.turn("stop", REMINDER);
  await a.after(MINUTE);
  a.answers(() => ({ text: "couldn't be reached", failed: true }));
  await a.turn("stop", REMINDER);
  for (let i = 0; i < 10; i++) await a.after(MINUTE);
  expect(a.requests).toHaveLength(5);
  expect(a.requests[0]).toMatchObject({ outcome: "asking-owner" });
});

test("one with an outcome is reminded of no more, whether the office took it or it waits on this computer; refused later, it is due again", async () => {
  const a = agent();
  const outcome: MultiplayerRequest = { do: "give-outcome", server, key: "k", point: "mpp-1", outcome: "used", words: "Done." };
  await a.took(state(fact()), came());
  await a.turn();
  expect(a.lines()).toEqual([REMINDER]);
  a.it.asked(outcome, { text: "held", held: true });
  expect(a.lines()).toEqual([]);
  await a.turn();
  await a.after(5 * MINUTE);
  expect(a.lines()).toEqual([]);
  await a.took({ type: "held-ended", what: "outcome", point: "mpp-1", text: "Isoplan: it was refused: no proof." });
  expect(a.lines()).toEqual(["Isoplan: your office refused what waited to be sent. Your agent is putting it right."]);
  expect(await a.turn()).toEqual(["Isoplan: it was refused: no proof."]);
  await a.after(MINUTE);
  expect(a.lines()).toEqual([REMINDER]);
  a.it.asked(outcome, { text: "taken" });
  await a.turn();
  await a.after(5 * MINUTE);
  expect(a.lines()).toEqual([]);
});

test("a held outcome that the office took and leaves to the owner has the agent ask them", async () => {
  const a = agent();
  await a.took(state(fact()), came());
  await a.turn();
  a.it.asked({ do: "give-outcome", server, key: "k", point: "mpp-1", outcome: "owner-chooses", words: "w" }, { text: "held", held: true });
  await a.took({ type: "multiplayer-outcome-taken", point: "mpp-1", text: "Isoplan: ask them." });
  expect(a.waiting()).toMatchObject([{ line: "Isoplan: Adam's message needs a decision from you. Your agent will ask you.", text: "Isoplan: ask them.", holds: false }]);
  a.goesIn();
  await a.after(5 * MINUTE);
  expect(a.lines()).toEqual([]);
});

test("an agent its person stopped is left alone until a turn of theirs has ended otherwise; one whose turn failed is reminded a minute later", async () => {
  const a = agent();
  await a.took(state(fact()), came());
  await a.turn("interrupt");
  await a.after(5 * MINUTE);
  expect(a.lines()).toEqual([]);
  // Isoplan's own prompt isn't theirs.
  await a.turn("stop", "Isoplan: check whether your change to cart.ts conflicts.");
  expect(a.lines()).toEqual([]);
  await a.turn("failed");
  expect(a.lines()).toEqual([]);
  await a.after(MINUTE);
  expect(a.lines()).toEqual([REMINDER]);
});

test("nothing of one that ended waits any more, and the agent is told quietly that it ended, once", async () => {
  const a = agent();
  await a.took(state(fact()), came());
  await a.turn();
  await a.took(came({ id: "mpp-2" }));
  const ended = state(fact({ state: "ended", news: true, ended: "Adam ended it." }));
  await a.took(ended, ended);
  expect(a.waiting()).toMatchObject([{ line: null, text: expect.stringMatching(/with Adam has ended[^]*Adam ended it/) }]);
  a.goesIn();
  await a.took(ended);
  await a.turn();
  expect(a.waiting()).toEqual([]);
});

test("one the office tells of no more is over too", async () => {
  const a = agent();
  await a.took(state(fact()), came(), state());
  expect(a.waiting()).toEqual([]);
});

test("while the owner's end of it waits for the office, messages wait too, and go in only if it is refused", async () => {
  const a = agent();
  await a.took(state(fact()));
  a.ending.add("mp-1");
  await a.took(came());
  await a.turn();
  expect(a.waiting()).toEqual([]);
  a.ending.delete("mp-1");
  await a.after(1000);
  expect(a.lines()).toEqual(["Isoplan: a message from Adam has come. Your agent is answering it now."]);
});
