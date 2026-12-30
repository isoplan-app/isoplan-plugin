// A person's prompt on its way through Isoplan's steps: what is for Isoplan, and in which order.

import { expect, test, vi } from "vitest";
import { HANDOVER_SKILL } from "../plugin-files.js";
import { runSteps } from "./chain.js";
import { commandsStep, type CommandsDoneHere } from "./commands.js";
import { commandIn, isForIsoplan, numberIn } from "./for-isoplan.js";
import { handoverCommand } from "./handover-command.js";
import type { PersonsPrompt } from "./step.js";

const prompt = (text: string, shown = { isFirst: true }) => ({ text, thread: { shown } }) as PersonsPrompt;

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

const handover = handoverCommand({ plugin: { text: (file) => (file === HANDOVER_SKILL ? "---\nname: handover\n---\n\n1. Call prepare_handover.\n" : "") } });

test("handover goes to the model; every other command is carried out here", async () => {
  const done = vi.fn(async (_p: PersonsPrompt, args: string) => ({ to: "person" as const, say: args }));
  const step = commandsStep({ handover, settings: done, menu: done, people: done, repos: done, take: done, connect: done, multiplayer: done } satisfies CommandsDoneHere);
  expect(await step(prompt("$isoplan:handover Sam"))).toBeNull();
  expect(await step(prompt("hello"))).toBeNull();
  expect(await step(prompt("$isoplan:connect isoplan://connect?x"))).toEqual({ to: "person", say: "isoplan://connect?x" });
});

test("a handover typed while the agent works has its instructions put to it, which Codex adds to a new turn's prompt alone, and the app told first; one that a program sent goes on as it is", async () => {
  let told = 0;
  const added = (by: "person" | "program" | "unknown") => ({ ...prompt("$isoplan:handover Sam"), isAddedToTurn: true, typedBy: async () => by, tellApp: async () => void told++ }) as PersonsPrompt;
  expect(await handover(added("person"), "Sam")).toEqual({ to: "model", context: expect.stringMatching(/^Isoplan: your person typed \$isoplan:handover while you work\. [^\n]*go on with what you were doing\.\n\n1\. Call prepare_handover\.$/) });
  expect(told).toBe(1);
  expect(await handover(added("program"), "Sam")).toBeNull();
  expect(told).toBe(1);
});

test("what to try next is said until the person hands over or opens the settings, by any of their names", async () => {
  const done = async () => null;
  const step = commandsStep({ handover: done, settings: done, menu: done, people: done, repos: done, take: done, connect: done, multiplayer: done });
  const isStillSaid = async (text: string) => {
    const shown = { isFirst: true };
    await step(prompt(text, shown));
    return shown.isFirst;
  };
  for (const other of ["hello", "$isoplan:take ABCD-EFGH", "$isoplan:connect"]) expect(await isStillSaid(other), other).toBe(true);
  for (const tried of ["$isoplan:handover Sam", "$isoplan:settings", "$isoplan:menu", "$isoplan:people", "$isoplan:repos"]) expect(await isStillSaid(tried), tried).toBe(false);
});
