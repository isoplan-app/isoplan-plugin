// The tools of an owner's agent in a multiplayer session: which may be called when, and what goes to the
// office. What the office and the app make of it is tested where they are.

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { testSession, type SessionOptions, type TestSession } from "../menus/session-fixture.js";
import type { ToolCall } from "../mcp/tools.js";
import { allowInvitation, heldInvitation, permission } from "../multiplayer/invitation.js";
import { takeLine } from "../runner-link/lines.js";
import type { ModelTool } from "./model-tool.js";
import { multiplayerGiveOutcome } from "./multiplayer-give-outcome.js";
import { multiplayerInvite } from "./multiplayer-invite.js";
import { multiplayerWriteBrief } from "./multiplayer-write-brief.js";

const SERVER = "wss://acme.example/data-layer";
const BRIEF = { title: "Refund limits", summary: "Adds limits.", brief: "refund() in cart.ts." };
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "owner", other: "Adam", state: "live", listening: true, ...more });
const point = (more: Partial<MultiplayerPoint> = {}): MultiplayerPoint => ({ id: "mpp-1a", multiplayer: "mp-1", kind: "different-approach", from: "Adam", text: "Use a table.", round: 1, revision: 1, state: "sent", at: new Date().toISOString(), ...more });
const state = ({ thread }: TestSession, sessions: MultiplayerFact[]) => takeLine(thread, { type: "multiplayer-state", v: 1, sessions, server: SERVER });

async function session(facts: MultiplayerFact[] | null = [], app: SessionOptions["app"] = () => ({ text: "" })) {
  const s = await testSession({ app });
  if (facts) state(s, facts);
  s.thread.toSay.length = 0;
  const call = (tool: ModelTool, args: object, more: Partial<ToolCall> = {}) => tool(s.parts).run(args as Record<string, unknown>, { thread: "lead", session: "lead", callId: "call-1", signal: new AbortController().signal, forms: { ask: async () => ({ did: "unseen" }) }, ...more });
  return { s, call, requests: () => s.asked.filter(({ type }) => type === "multiplayer").map(({ request }) => request as Record<string, unknown>) };
}

test("an invitation takes the person's own command, goes to whom they named with what they asked, and works once", async () => {
  const { s, call, requests } = await session([], () => (state(s, [fact({ state: "invited", other: "Adam Lee" })]), { text: "Adam Lee is invited." }));
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toEqual({ text: expect.stringMatching(/^Only your person invites someone: they type \$isoplan:multiplayer/), failed: true });
  allowInvitation(s.thread, "adam the refund limits");
  expect(await call(multiplayerInvite, { person: "Sam", ...BRIEF })).toMatchObject({ failed: true, text: expect.stringContaining("Nobody was invited") });
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF, title: "" })).toMatchObject({ failed: true, text: expect.stringContaining("`title` is missing") });
  expect(requests()).toEqual([]);
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toEqual({ text: "Adam Lee is invited." });
  expect(requests()).toEqual([{ do: "invite", servers: [SERVER], key: "call-1", personKey: "key of lead", person: "adam", view: "the refund limits", ...BRIEF }]);
  expect(s.thread.toSay).toEqual([expect.stringMatching(/^You invited Adam Lee\. Once they join/)]);
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toMatchObject({ failed: true, text: expect.stringContaining("once for each invitation") });
});

test("one the office refuses can be put right with the same command; one it can't take now waits, and nobody else is invited meanwhile", async () => {
  let answer: { text: string; failed?: true; held?: true } = { text: "There are two Adams.", failed: true };
  const { s, call } = await session([], () => answer);
  allowInvitation(s.thread, "adam lee");
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toEqual({ text: "There are two Adams.", failed: true });
  expect(permission(s.thread)).toEqual({ typed: "adam lee", busy: false });
  answer = { text: "It waits.", held: true };
  expect(await call(multiplayerInvite, { person: "adam lee", ...BRIEF })).toEqual({ text: "It waits." });
  expect([permission(s.thread), heldInvitation(s.thread)]).toEqual([null, "adam lee"]);
  expect(s.thread.toSay).toEqual(["Your office can't be reached now. Once it can, your invitation goes to adam lee."]);
});

test("with the command as the session's first prompt, the tool waits until an office says that it can", async () => {
  const { s, call } = await session(null);
  allowInvitation(s.thread, "adam");
  setTimeout(() => state(s, []), 300);
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toEqual({ text: "They are invited." });
  expect(s.thread.toSay).toEqual([expect.stringMatching(/^You invited adam\./)]);
});

test("the brief is written only when one is asked for, and only by the session's own agent", async () => {
  const { s, call, requests } = await session();
  expect(await call(multiplayerWriteBrief, BRIEF)).toMatchObject({ failed: true, text: expect.stringContaining("No brief is asked for now") });
  state(s, [fact({ state: "writing" })]);
  expect(await call(multiplayerWriteBrief, BRIEF, { thread: "sub" })).toMatchObject({ failed: true, text: expect.stringContaining("not a subagent") });
  expect(await call(multiplayerWriteBrief, BRIEF)).toEqual({ text: "Adam is invited, with your brief. Carry on." });
  expect(requests()).toEqual([{ do: "write-brief", server: SERVER, key: "call-1", multiplayer: "mp-1", ...BRIEF }]);
});

test("an outcome goes to the office of a live one, and its person reads what they chose or answered in the session", async () => {
  const { s, call, requests } = await session([fact()]);
  for (const one of [point(), point({ id: "mpp-2b", kind: "question" })]) takeLine(s.thread, { type: "multiplayer-point", v: 1, point: one, server: SERVER });
  s.thread.toSay.length = 0;
  expect(await call(multiplayerGiveOutcome, { point: "mpp-1a", outcome: "owner-chooses", words: "It uses a column now." })).toEqual({ text: "Adam is told. Carry on." });
  expect(s.thread.toSay).toEqual([]);
  expect(await call(multiplayerGiveOutcome, { point: "mpp-1a", outcome: "owner-chose", words: "A table.", choice: "Change to a table", owner_said: "Yes, change it" })).toMatchObject({ text: expect.any(String) });
  await call(multiplayerGiveOutcome, { point: "mpp-2b", outcome: "owner-chose", words: "Five.", owner_said: "Five" });
  expect(s.thread.toSay).toEqual(["Adam is told you chose: Change to a table", "Adam has your answer: Five"]);
  expect(requests()[1]).toEqual({ do: "give-outcome", server: SERVER, key: "call-1", point: "mpp-1a", outcome: "owner-chose", words: "A table.", choice: "Change to a table", ownerSaid: "Yes, change it" });
  expect(await call(multiplayerGiveOutcome, { point: "1a", outcome: "used", words: "x" })).toMatchObject({ failed: true, text: expect.stringContaining("mpp- and letters") });
  expect(await call(multiplayerGiveOutcome, { point: "mpp-1a", outcome: "owner-chose", words: "x" })).toMatchObject({ failed: true, text: expect.stringContaining("`owner_said` is missing") });
  state(s, [fact({ state: "ended", news: true })]);
  expect(await call(multiplayerGiveOutcome, { point: "mpp-1a", outcome: "used", words: "x" })).toMatchObject({ failed: true, text: expect.stringContaining("has ended") });
  expect(requests()).toHaveLength(3);
});

test("an app that can't be reached is said to the agent, and the invitation can still be made", async () => {
  const { s, call } = await session();
  s.parts.askApp = async () => "unreachable";
  allowInvitation(s.thread, "adam");
  expect(await call(multiplayerInvite, { person: "adam", ...BRIEF })).toMatchObject({ failed: true, text: expect.stringContaining("nothing was sent") });
  expect(permission(s.thread)).toEqual({ typed: "adam", busy: false });
});
