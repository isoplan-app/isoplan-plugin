// Asking the lead (isoplan-app#361): askLead and replyToLead, and a lead messaging a session it
// started (isoplan-app#362): messageSession, against a fake office server on a fake side link, and
// what the agent is told of each answer.

import { PROTOCOL_VERSION, type AskedMessage, type DataLayerMessage, type OfficeServerMessage, type TaskFact } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { SideLink } from "../handoff/connection.js";
import { askLead, messageSession, replyToLead } from "./lead.js";
import { answeredAlreadyText, askedLeadText, messageSentText, notAskedText, notMessagedText, repliedText } from "./lead-text.js";

const v = PROTOCOL_VERSION;

// A server that answers each message sent with what `answer` gives.
function fakeServer(answer: (m: DataLayerMessage) => OfficeServerMessage) {
  const sent: DataLayerMessage[] = [];
  const inbox: OfficeServerMessage[] = [];
  const link: SideLink = {
    send(m) {
      sent.push(m);
      inbox.push(answer(m));
    },
    next: async (wanted) => {
      const i = inbox.findIndex((m) => m.type === "error" || wanted(m));
      if (i < 0) throw new Error("the office server didn't answer in time");
      return inbox.splice(i, 1)[0] as never;
    },
    close: async () => {},
  };
  return { link, sent };
}

const asked = (more: Partial<AskedMessage> = {}): AskedMessage => ({ type: "asked", v, question: "q-1", text: "Keep files in the record?", state: "asking", owner: "Adam", key: "toolu_1", lead: "claude-code:lead-1", ...more });

test("a question goes once under the call's id, for the attempt, and the agent is told to end its turn; a refusal says what to do instead", async () => {
  const { link, sent } = fakeServer(() => asked());
  expect(await askLead(link, { key: "toolu_1", task: "t-1", attempt: "a-1", question: " Keep files in the record? " })).toEqual({ text: askedLeadText({ question: "q-1" }) });
  expect(sent).toEqual([{ type: "ask-lead", v, key: "toolu_1", task: "t-1", attempt: "a-1", question: "Keep files in the record?" }]);
  expect(askedLeadText({ question: "q-1" })).toMatch(/End your turn now, and don't poll/);

  const instead = "This attempt has ended, reported or cancelled, so it can ask nothing more; end your turn.";
  const refused = fakeServer((m) => ({ type: "task-refused", v, key: (m as { key: string }).key, code: "attempt-ended", instead }));
  expect(await askLead(refused.link, { key: "toolu_2", task: "t-1", attempt: "a-1", question: "Why?" })).toEqual({ text: notAskedText(instead), failed: true });
});

test("a reply is sent for the question; one answered already keeps its first answer, which the lead is shown", async () => {
  const { link, sent } = fakeServer(() => asked({ state: "answered", answer: "Yes." }));
  expect(await replyToLead(link, { key: "toolu_3", question: "q-1", answer: " Yes. " })).toEqual({ text: repliedText({ question: "q-1" }) });
  expect(sent).toEqual([{ type: "lead-reply", v, key: "toolu_3", question: "q-1", answer: "Yes." }]);
  const again = fakeServer(() => asked({ state: "answered", answer: "Yes." }));
  expect(await replyToLead(again.link, { key: "toolu_4", question: "q-1", answer: "No." })).toEqual({ text: answeredAlreadyText({ question: "q-1", answer: "Yes." }) });
});

test("a message goes once under the call's id, for the attempt, and the lead is told which happened: the turn's end or a follow-up (#362)", async () => {
  const task = { id: "t-1", spec: "Build part 1.", deps: [], lead: "claude-code:lead-1", createdBy: { id: "claude:adam", name: "Adam" }, state: "working", attempt: "a-2", failures: 0, createdAt: "2026-11-26T12:00:00.000Z" } satisfies TaskFact;
  const answer = (delivery: "turn-end" | "follow-up", attempt: string) => (m: DataLayerMessage): OfficeServerMessage => ({ type: "task", v, key: (m as { key: string }).key, task, attempts: [], message: { id: "m-1", delivery, attempt, session: "claude-code:s2" } });
  const steer = fakeServer(answer("turn-end", "a-1"));
  expect(await messageSession(steer.link, { key: "toolu_5", attempt: "a-1", text: " Keep the paths relative. " })).toEqual({ text: messageSentText({ delivery: "turn-end", attempt: "a-1", session: "claude-code:s2" }, "t-1") });
  expect(steer.sent).toEqual([{ type: "message-session", v, key: "toolu_5", attempt: "a-1", text: "Keep the paths relative." }]);
  expect(messageSentText({ delivery: "turn-end", attempt: "a-1", session: "claude-code:s2" }, "t-1")).toMatch(/gets your message once its current turn ends/);

  const more = fakeServer(answer("follow-up", "a-2"));
  expect((await messageSession(more.link, { key: "toolu_6", attempt: "a-1", text: "Now add the migration." })).text).toMatch(/started a follow-up on task t-1: attempt a-2, in the same session/);

  const instead = "Only the lead that started this session, or that lead's person from the floor, can message it, so ask them to send it.";
  const refused = fakeServer((m) => ({ type: "task-refused", v, key: (m as { key: string }).key, code: "not-lead", instead }));
  expect(await messageSession(refused.link, { key: "toolu_7", attempt: "a-1", text: "Stop." })).toEqual({ text: notMessagedText(instead), failed: true });
});
