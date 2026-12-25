// ask_earlier_session, and an answer that comes after it stopped waiting: when the question is asked, what
// the model is told, and that a late answer reaches it once and is only then said to be read.

import { expect, test } from "vitest";
import { recordTakenOffice } from "../../handoff/taken-office.js";
import type { DataLayerLine } from "../../lines.js";
import { createEvents } from "../runner-link/events.js";
import { askEarlierSession } from "./ask-earlier-session.js";
import { heardForTools } from "./heard.js";
import { codexSession } from "./session-fixture.js";

const QUESTION = { question: "Why the voucher table?" };

test("the question goes to the offices that let the session ask, under the call's own id, and is answered as the office answers", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Answer from the earlier session" });
  s.thread.mayAsk = new Map([[s.office.server, true], ["ws://other/data-layer", false]]);
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "Answer from the earlier session" });
  expect(s.told.at(-1)).toEqual({ type: "ask", session: s.thread.id, cwd: s.clone, servers: [s.office.server], key: "call-1", ...QUESTION });
  s.app.text = () => ({ text: "It was dropped.", failed: true });
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "It was dropped.", failed: true });
  expect(await askEarlierSession(s.parts).run({ question: " " }, s.call())).toMatchObject({ failed: true });
});

test("a session that took no handover is told that asking is off, at once; one that has just taken one waits for the office's word", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Answer" });
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toMatchObject({ text: expect.stringContaining("off now"), failed: true });
  expect(s.told).toEqual([]);
  await recordTakenOffice(s.parts.claudeDir, s.thread.id, s.office.server);
  setTimeout(() => s.thread.mayAsk.set(s.office.server, true), 300);
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "Answer" });
  // A subagent's process hears none of it: the office says whether it may.
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call({ thread: "a-subagent" }))).toEqual({ text: "Answer" });
  expect(s.told.at(-1)).toMatchObject({ session: s.thread.id, servers: [s.office.server] });
});

test("a late answer goes to the agent with its next hook, once, and the office hears that it was read only then", async () => {
  const s = await codexSession();
  const heard = heardForTools(s.parts);
  const asked = (more: object) => ({ type: "asked", v: 1, question: "q1", text: "Why?", owner: "Sam", server: s.office.server, ...more }) as unknown as DataLayerLine;
  heard(s.thread, asked({ state: "queued" }));
  heard(s.thread, asked({ state: "answered", answer: "An expert's", expert: "decisions" }));
  expect(s.thread.owed).toEqual([]);
  heard(s.thread, asked({ state: "answered", answer: "For the audit." }));
  // Said again to a session's new connection, before it was read.
  heard(s.thread, asked({ state: "answered", answer: "For the audit." }));
  expect(s.told).toEqual([]);

  const events = createEvents({ askApp: (async () => ({ answer: {} })) as never, connected: async () => true, answerMs: 1000, retryMs: 50, log: () => {} });
  const next = () => events.tell(s.thread, { source: "codex", session: s.thread.id, thread: s.thread.id, at: 1, event: "PostToolUse", data: { cwd: s.clone } } as never);
  expect((await next()).context).toMatch(/late reply to your question q1[^]*> For the audit\./);
  expect(s.told).toEqual([{ type: "ask", session: s.thread.id, cwd: s.clone, servers: [s.office.server], ack: "q1" }]);
  // Told again after that, it is only said to be read once more.
  heard(s.thread, asked({ state: "answered", answer: "For the audit." }));
  expect((await next()).context).toBeUndefined();
  expect(s.told).toHaveLength(2);
  events.stop();
});
