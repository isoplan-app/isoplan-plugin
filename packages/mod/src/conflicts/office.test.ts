// What a session asks an office, across a connection that drops.

import type { ConflictCheckMessage, ConflictOutcomeMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { ConflictsSent } from "./messages.js";
import { createOffice } from "./office.js";

const check: ConflictCheckMessage = { type: "conflict-check", v: 1, id: "cf-1", now: "a".repeat(32), versions: [] };
const outcome: ConflictOutcomeMessage = { type: "conflict-outcome", v: 1, id: "cf-1", key: "toolu_1", round: 1, outcome: "agree", holds: "a".repeat(32) };
const line = () => {
  const sent: ConflictsSent[] = [];
  return { sent, send: (m: ConflictsSent) => (sent.push(m), true) };
};

test("a check is answered by the message for its conflict", async () => {
  const office = createOffice("https://a.example");
  const { sent, send } = line();
  office.connected(send);
  const answer = office.check(check);
  expect(sent).toEqual([check]);
  const checked = { type: "conflict-checked", v: 1, id: "cf-1", session: "claude-code:sam", result: "clean" } as const;
  expect(office.answered(checked)).toBe(true);
  expect(await answer).toBe(checked);
  expect(office.answered(checked)).toBe(false);
});

test("what has no answer yet goes again on the next connection, an outcome under the same key", async () => {
  const office = createOffice("https://a.example");
  const asked = office.outcome(outcome);
  void office.check(check);
  const [first, second] = [line(), line()];
  office.connected(first.send);
  expect(first.sent).toEqual([outcome, check]);
  const answer = { type: "conflict-outcome-answer", v: 1, id: "cf-1", key: "toolu_1", ok: true } as const;
  expect(office.answered(answer)).toBe(true);
  expect(await asked).toBe(answer);
  office.connected(second.send);
  expect(second.sent).toEqual([check]);
});

test("nothing is waited for once the conflict is over, or the session", async () => {
  const office = createOffice("https://a.example");
  const [one, two] = [office.check(check), office.outcome({ ...outcome, id: "cf-2" })];
  office.forget("cf-1");
  expect(await one).toBe(null);
  office.gone();
  expect(await two).toBe(null);
  expect(office.send(check)).toBe(false);
});
