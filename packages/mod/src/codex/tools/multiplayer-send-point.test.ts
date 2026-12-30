// multiplayer_send_point in a colleague's Codex session: when it may be called, by whom, and what goes to
// the office. What becomes of a message is tested in runner/multiplayer/ and in the office.

import fs from "node:fs";
import path from "node:path";
import type { MultiplayerFact } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { tempRoot } from "../../data-layer/fixture.js";
import { turnSeen } from "../hook-tool/running-turn.js";
import type { ToolCall } from "../mcp/tools.js";
import { testSession, type SessionOptions } from "../menus/session-fixture.js";
import { takeLine } from "../runner-link/lines.js";
import { multiplayerSendPoint } from "./multiplayer-send-point.js";

const SERVER = "wss://acme.example/data-layer";
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true, ...more });
const BLOCKER = { kind: "blocker", text: " Orders lock after an hour. ", reason: "orders.ts:12" };

/** `began`: who Codex's transcript says began the turn, with its first prompt; `added`: they typed another into it since. */
async function colleagues({ facts = [fact()] as MultiplayerFact[] | null, began = "user", added = false, prompt = "Tell him orders lock", app = (() => ({ text: "Adam's agent has it." })) as SessionOptions["app"] } = {}) {
  const s = await testSession({ app });
  const state = (sessions: MultiplayerFact[]) => takeLine(s.thread, { type: "multiplayer-state", v: 1, sessions, server: SERVER });
  s.thread.shown.colleagueOf = "Adam";
  if (facts) state(facts);
  const transcript = path.join(tempRoot(), "s.jsonl");
  const line = (payload: object) => JSON.stringify({ type: "event_msg", payload: { turn_id: "t1", ...payload } });
  fs.writeFileSync(transcript, [line({ type: "task_started", ...(began && { turn_attribution: { turn_trigger: began } }) }), line({ type: "item_completed", item: { type: "UserMessage" } }), ""].join("\n"));
  const typed = (text: string): AgentEvent => ({ source: "codex", session: "lead", thread: "lead", at: 1, event: "UserPromptSubmit", data: { turn_id: "t1", transcript_path: transcript, prompt: text, cwd: "/repo", model: "m", permission_mode: "default" } });
  // Told twice, as one that a step of Isoplan's tells the app of itself is.
  const first = typed(prompt);
  for (const event of [first, first, ...(added ? [typed("Tell him orders lock")] : [])]) turnSeen(s.thread, event);
  const call = (args: object, more: Partial<ToolCall> = {}) => multiplayerSendPoint(s.parts).run(args as Record<string, unknown>, { thread: "lead", session: "lead", callId: "call-1", signal: new AbortController().signal, forms: { ask: async () => ({ did: "unseen" }) }, ...more });
  return { s, state, call, requests: () => s.asked.filter(({ type }) => type === "multiplayer").map(({ request }) => request) };
}

test("what the person said goes to the owner's office under the call's own id, and the agent hears that it did", async () => {
  const { call, requests } = await colleagues();
  expect(await call(BLOCKER)).toEqual({ text: "Adam's agent has it." });
  expect(await call({ kind: "question", text: "Why a table?", about: "mpp-1a" })).toEqual({ text: "Adam's agent has it." });
  expect(requests()).toEqual([
    { do: "send-point", server: SERVER, key: "call-1", multiplayer: "mp-1", kind: "blocker", text: "Orders lock after an hour.", reason: "orders.ts:12" },
    { do: "send-point", server: SERVER, key: "call-1", multiplayer: "mp-1", kind: "question", text: "Why a table?", about: "mpp-1a" },
  ]);
});

test("what is wrong with one is said, and nothing is sent; the office's own refusal is passed on", async () => {
  const { call, requests } = await colleagues();
  expect(await call({ ...BLOCKER, kind: "rant" })).toEqual({ text: "Give one of these as `kind`: heads-up, blocker, different-approach, question.", failed: true });
  expect(await call({ kind: "blocker", text: "No." })).toMatchObject({ text: expect.stringContaining("`reason` is missing"), failed: true });
  expect(await call({ kind: "heads-up", text: "x".repeat(1501) })).toMatchObject({ text: expect.stringContaining("at most 1500"), failed: true });
  expect(await call({ ...BLOCKER, about: "the first" })).toMatchObject({ text: expect.stringContaining("`about` is the id"), failed: true });
  expect(requests()).toEqual([]);
  const refused = await colleagues({ app: () => ({ text: "It has a password in it.", failed: true }) });
  expect(await refused.call(BLOCKER)).toEqual({ text: "It has a password in it.", failed: true });
});

test("in a turn the person neither began nor spoke in, the agent is to ask them first", async () => {
  const LINE = "Isoplan: there is news of what you sent Adam. Your agent will say what it is.";
  const ask = { text: "Ask your person first: this turn wasn't started by them. Put it to them in your answer, and send it only once they say yes.", failed: true };
  const woken = await colleagues({ began: "queue", prompt: LINE });
  expect(await woken.call(BLOCKER)).toEqual(ask);
  expect(woken.requests()).toEqual([]);
  // They typed into it since.
  expect(await (await colleagues({ began: "queue", added: true, prompt: LINE })).call(BLOCKER)).toEqual({ text: "Adam's agent has it." });
  // Codex doesn't say who began it: Isoplan's own line isn't theirs, any other is taken for it.
  expect(await (await colleagues({ began: "", prompt: LINE })).call(BLOCKER)).toEqual(ask);
  expect(await (await colleagues({ began: "" })).call(BLOCKER)).toEqual({ text: "Adam's agent has it." });
});

test("nothing is sent once it ended, from a session that is no colleague's, or by a subagent; just opened again, the session waits for its office's word", async () => {
  const over = { text: "The multiplayer session with Adam isn't running now, so nothing can be sent. Tell your person so.", failed: true };
  const ended = await colleagues({ facts: [fact({ state: "ended", ended: "Adam ended it." })] });
  expect(await ended.call(BLOCKER)).toEqual(over);
  expect(await ended.call(BLOCKER, { thread: "subagent" })).toMatchObject({ failed: true, text: expect.stringContaining("not a subagent") });
  const own = await colleagues({ facts: [] });
  own.s.thread.shown.colleagueOf = null;
  expect(await own.call(BLOCKER)).toEqual({ text: "The multiplayer session isn't running now, so nothing can be sent. Tell your person so.", failed: true });
  const again = await colleagues({ facts: null });
  setTimeout(() => again.state([fact()]), 300);
  expect(await again.call(BLOCKER)).toEqual({ text: "Adam's agent has it." });
});
