// A person's prompt on its way through Isoplan's steps: what is for Isoplan, and in which order.

import { expect, test, vi } from "vitest";
import { runSteps } from "./chain.js";
import { commandsStep, type CommandsDoneHere } from "./commands.js";
import { commandIn, isForIsoplan, numberIn } from "./for-isoplan.js";
import type { PersonsPrompt } from "./step.js";

const prompt = (text: string) => ({ text }) as PersonsPrompt;

test("a command is one only at the start of the prompt, by its own name, typed or picked from Codex's list", () => {
  expect(commandIn("$isoplan:take ABCD-EFGH")).toEqual({ name: "take", args: "ABCD-EFGH" });
  expect(commandIn("  $isoplan:handover Sam\nfix the login ")).toEqual({ name: "handover", args: "Sam\nfix the login" });
  expect(commandIn("[$isoplan:settings](/home/me/.codex/plugins/cache/isoplan/skills/settings/SKILL.md) ")).toEqual({ name: "settings", args: "" });
  for (const other of ["what does $isoplan:take do?", "$isoplan:takes", "$isoplan:else", "$other:take", "isoplan:take", "take ABCD-EFGH"]) expect(commandIn(other), other).toBeNull();
});

test("a number is one only alone", () => {
  expect(numberIn(" 2 ")).toBe(2);
  for (const other of ["2 files", "1.", "v1", "1234", ""]) expect(numberIn(other), other).toBeNull();
});

test("a session Codex named after what was typed for Isoplan has no name of its own", () => {
  for (const name of ["1", "$isoplan:take ABCD-E", "[$isoplan:settings](C:\\Users"]) expect(isForIsoplan(name), name).toBe(true);
  for (const name of ["Fix 1 bug", "Isoplan's login"]) expect(isForIsoplan(name), name).toBe(false);
});

test("the first step that takes a prompt has it, and one that fails has taken it: it never becomes a prompt for the model", async () => {
  const after = vi.fn(() => null);
  expect(await runSteps([() => null, () => ({ to: "person", say: "Done." }), after], prompt("1"), () => {})).toEqual({ to: "person", say: "Done." });
  expect(after).not.toHaveBeenCalled();
  expect(await runSteps([() => Promise.reject(new Error("no")), after], prompt("1"), () => {})).toMatchObject({ to: "person", say: expect.stringContaining("Isoplan") });
  expect(after).not.toHaveBeenCalled();
  expect(await runSteps([after], prompt("hello"), () => {})).toBeNull();
});

test("handover goes to the model; every other command is carried out here", async () => {
  const done = vi.fn(async (_p: PersonsPrompt, args: string) => ({ to: "person" as const, say: args }));
  const step = commandsStep({ settings: done, menu: done, people: done, repos: done, take: done, connect: done } satisfies CommandsDoneHere);
  expect(await step(prompt("$isoplan:handover Sam"))).toBeNull();
  expect(await step(prompt("hello"))).toBeNull();
  expect(await step(prompt("$isoplan:connect isoplan://connect?x"))).toEqual({ to: "person", say: "isoplan://connect?x" });
});
