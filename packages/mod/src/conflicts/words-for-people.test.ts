// The one line a person reads of a conflict, in either agent.

import { expect, test } from "vitest";
import { resolvedLine } from "../codex/tools/settled-conflict.js";
import type { ConflictNoticeLine } from "./lines.js";
import { wordsForPeople } from "./words-for-people.js";

const line: ConflictNoticeLine = { type: "conflict-notice", v: 1, server: "https://office.example", id: "cf-1", revision: 2, how: "resolved", with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding." };
const own = { with: 'your session "Fix the total"', own: true as const };

test("resolved, in the words conflict_resolved has in Codex today", () => {
  expect(wordsForPeople(line)).toEqual({ text: "Conflict resolved with Sam's agent · Cart total · medium", summary: line.summary });
  expect(wordsForPeople(line).text).toBe(resolvedLine(line));
  expect(wordsForPeople({ ...line, ...own }).text).toBe('Conflict resolved with your session "Fix the total" · Cart total · medium');
  expect(wordsForPeople({ ...line, ...own }).text).toBe(resolvedLine({ ...line, ...own }));
});

test("resolved, but the agents think the people should look at it, or left to them: who to talk to", () => {
  const high = { text: "Conflict with Sam · Cart total · high severity: talk to Sam about it.", summary: line.summary };
  expect(wordsForPeople({ ...line, severity: "high" })).toEqual(high);
  expect(wordsForPeople({ ...line, how: "for-people" })).toEqual(high);
  expect(resolvedLine({ ...line, severity: "high" })).toBe(`${high.text} ${high.summary}`);
  expect(wordsForPeople({ ...line, ...own, how: "for-people" }).text).toBe('Conflict with your session "Fix the total" · Cart total · high severity: decide which of the two stays.');
});

test("the other session closed", () => {
  expect(wordsForPeople({ ...line, how: "session-closed" })).toEqual({ text: "Conflict with Sam · Cart total · Sam's session is closed: talk to Sam about it.", summary: line.summary });
  expect(wordsForPeople({ ...line, ...own, how: "session-closed" }).text).toBe('Conflict with your session "Fix the total" · Cart total · that session is closed: decide which of the two stays.');
});

test("no answer yet", () => {
  expect(wordsForPeople({ ...line, how: "no-answer" })).toEqual({ text: "Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered" });
  expect(wordsForPeople({ ...line, ...own, how: "no-answer" }).text).toBe('Conflict with your session "Fix the total" · Cart total · not resolved yet: its agent hasn\'t answered');
});

test("one line, whatever an agent wrote", () => {
  expect(wordsForPeople({ ...line, title: "Cart\n\u001b[31mtotal", summary: "One.\r\nTwo." })).toEqual({ text: "Conflict resolved with Sam's agent · Cart [31mtotal · medium", summary: "One. Two." });
});
