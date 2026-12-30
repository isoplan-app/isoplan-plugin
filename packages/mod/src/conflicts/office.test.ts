// What a session asks an office, across a connection that drops.

import type { ConflictCheckMessage, ConflictOutcomeMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { ConflictsSent } from "./messages.js";
import { createOffice } from "./office.js";

const key = (letter: string) => `${letter.repeat(43)}=`;
const check: ConflictCheckMessage = { type: "conflict-check", v: 1, id: "cf-1", publicKey: key("K"), proof: "a".repeat(64) };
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
  const checked = { type: "conflict-checked", v: 1, id: "cf-1", session: "claude-code:sam", answers: check.publicKey, result: "clean" } as const;
  expect(office.answered(checked)).toBe(true);
  expect(await answer).toBe(checked);
  expect(office.answered(checked)).toBe(false);
});

test("a late answer to the comparison before counts for nothing, nor does the key that this one goes by already, come twice", async () => {
  const office = createOffice("https://a.example");
  office.connected(line().send);
  const sams = { type: "conflict-checked", v: 1, id: "cf-1", session: "claude-code:sam" } as const;
  const before = office.check({ ...check, publicKey: key("B") });
  const first = office.check(check);
  // Asked anew: the one before isn't waited for any more.
  expect(await before).toBe(null);
  expect(office.answered({ ...sams, answers: key("B"), result: "clean" })).toBe(false);
  const began = { ...sams, answers: check.publicKey, result: "key", publicKey: key("S"), proof: "b".repeat(64) } as const;
  expect(office.answered(began)).toBe(true);
  expect(await first).toBe(began);

  const second = office.check({ ...check, numbers: { exchange: key("S"), sealed: "" } });
  expect(office.answered(began)).toBe(false);
  // The other side's app has started again, and has another.
  const anew = { ...began, publicKey: key("T") };
  expect(office.answered(anew)).toBe(true);
  expect(await second).toBe(anew);
});

test("a side that gives the comparison up names no check of the other's: whatever is asked has its answer", async () => {
  const office = createOffice("https://a.example");
  office.connected(line().send);
  const asked = office.check(check);
  const gaveUp = { type: "conflict-checked", v: 1, id: "cf-1", session: "claude-code:sam", result: "cannot-tell" } as const;
  expect(office.answered(gaveUp)).toBe(true);
  expect(await asked).toBe(gaveUp);
});

test("what has no answer yet goes again on the next connection, an outcome under the same key", async () => {
  const office = createOffice("https://a.example");
  const asked = office.outcome(outcome);
  void office.check(check);
  const [first, second] = [line(), line()];
  expect([office.waitsFor(outcome), office.waitsFor({ ...outcome, key: "toolu_2" })]).toEqual([true, false]);
  office.connected(first.send);
  expect(first.sent).toEqual([outcome, check]);
  const answer = { type: "conflict-outcome-answer", v: 1, id: "cf-1", key: "toolu_1", ok: true } as const;
  expect(office.answered(answer)).toBe(true);
  expect(await asked).toBe(answer);
  expect(office.waitsFor(outcome)).toBe(false);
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
