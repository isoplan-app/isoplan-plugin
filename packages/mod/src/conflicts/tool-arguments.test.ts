// What an agent gives agree_on_conflict, and what it is told is wrong with it.

import { MAX_CONFLICT_SUMMARY_LENGTH, MAX_CONFLICT_TITLE_LENGTH, MAX_CONFLICT_WHY_LENGTH } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { saidIn } from "./tool-arguments.js";
import { LIMITS } from "./tool-schema.js";

const proposal = { outcome: "propose", file: " src/cart.ts ", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding.", why: "You wanted it rounded; I kept that." };

test("the limits are the contract's", () => {
  expect(LIMITS).toEqual({ title: MAX_CONFLICT_TITLE_LENGTH, summary: MAX_CONFLICT_SUMMARY_LENGTH, why: MAX_CONFLICT_WHY_LENGTH });
});

test("a proposal has all of it, trimmed", () => {
  expect(saidIn(proposal)).toEqual({ said: { ...proposal, file: "src/cart.ts" } });
});

test("agreeing takes the file alone: what else came with it goes nowhere", () => {
  expect(saidIn({ ...proposal, outcome: "agree" })).toEqual({ said: { outcome: "agree", file: "src/cart.ts" } });
});

test("leaving it to the people needs a title and a summary, and is high whatever the agent called it", () => {
  expect(saidIn({ outcome: "leave-to-people", file: "a.ts", title: "Cart total", summary: "Two ways to round." })).toEqual({ said: { outcome: "leave-to-people", file: "a.ts", title: "Cart total", severity: "high", summary: "Two ways to round." } });
  expect(saidIn({ outcome: "leave-to-people", file: "a.ts", title: "Cart total", severity: "low", summary: "Two ways to round.", why: "Ours has to stay." })).toEqual({ said: { outcome: "leave-to-people", file: "a.ts", title: "Cart total", severity: "high", summary: "Two ways to round.", why: "Ours has to stay." } });
});

test("what is missing or too long is said, all of it at once", () => {
  expect(saidIn({ ...proposal, outcome: "maybe" })).toEqual({ problem: "Nothing was sent. Give one of these as `outcome`: propose, agree, leave-to-people." });
  expect(saidIn({ ...proposal, file: "" })).toEqual({ problem: "Nothing was sent. `file` is missing. Put that right and call it again." });
  expect(saidIn({ ...proposal, title: "x".repeat(41), summary: "", severity: "huge", why: undefined })).toEqual({
    problem: "Nothing was sent. `title` is 41 characters; at most 40 go in. `summary` is missing. `why` is missing. `severity` is one of low, medium, high. Put that right and call it again.",
  });
});
