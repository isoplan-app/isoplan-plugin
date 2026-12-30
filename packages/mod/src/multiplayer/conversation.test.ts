// What counts as said between the owner and their agent, off transcript lines shaped as Claude Code
// writes them, read through the data layer's own source.

import { expect, test } from "vitest";
import path from "node:path";
import fs from "node:fs";
import { agent, at, gitRepo, line, NOW, session, sourceIn, tempRoot } from "../data-layer/fixture.js";
import { KEPT } from "./conversation.js";

const human = { origin: { kind: "human" } };
let n = 0;
const id = (extra: object = {}) => ({ uuid: `u${++n}`, ...extra });

const words = (c: { said: readonly { from: string; text: string }[] }) => c.said.map((s) => [s.from, s.text]);

async function said(make: (cwd: string) => Parameters<typeof session>[2], config = {}) {
  const home = tempRoot();
  const cwd = gitRepo(path.join(home, "repo"));
  const file = session(home, "s1", make(cwd));
  const source = sourceIn(home, { config });
  return { home, cwd, file, source, conversation: (await source("s1", cwd)).conversation! };
}

test("the owner's typed words and the agent's text pass, in order; tools, their output, meta lines, summaries, interruptions, notes and other sessions' messages don't", async () => {
  const { conversation } = await said((cwd) => [
    line.user(cwd, "Add a refund button", 100, id(human)),
    line.text(cwd, "I'll read the rules first.", 99, id()),
    line.tool(cwd, "Bash", { command: "cat secrets" }, 98, id()),
    line.result(cwd, "x", { stdout: "OUTPUT" }, 97),
    line.user(cwd, "META", 96, id({ ...human, isMeta: true })),
    line.user(cwd, "SUMMARY", 95, id({ ...human, isCompactSummary: true })),
    line.user(cwd, "[Request interrupted by user]", 94, id()),
    line.user(cwd, "<task-notification>done</task-notification>", 93, id({ origin: { kind: "task-notification" } })),
    line.user(cwd, "PEER", 92, id({ origin: { kind: "peer", name: "other" } })),
    line.user(cwd, "The isoplan plugin sent a message:\nISOPLAN", 91, id({ origin: { kind: "plugin", name: "isoplan" }, pluginPrompt: { name: "isoplan", text: "ISOPLAN" } })),
    line.user(cwd, "OTHER PLUGIN", 90, id({ origin: { kind: "plugin", name: "else", asUser: true } })),
    line.user(cwd, "UNKNOWN", 89, id()),
    line.text(cwd, "SIDECHAIN", 88, id({ isSidechain: true })),
    { ...line.text(cwd, "API ERROR", 87, id()), message: { model: "<synthetic>", content: [{ type: "text", text: "API ERROR" }] } },
    line.text(cwd, "Done.", 86, id()),
  ]);
  expect(words(conversation)).toEqual([["owner", "Add a refund button"], ["agent", "I'll read the rules first."], ["agent", "Done."]]);
  expect(conversation.missingUntil).toBeNull();
});

test("what the owner typed while the agent worked, sent from the floor, or typed as a command is theirs", async () => {
  const queued = (cwd: string, prompt: unknown, more: object, age: number) => ({ type: "attachment", cwd, timestamp: at(age), uuid: `a${++n}`, attachment: { type: "queued_command", commandMode: "prompt", prompt, origin: { kind: "human" }, ...more } });
  const { conversation } = await said((cwd) => [
    queued(cwd, "wait, use euros", {}, 80),
    queued(cwd, [{ type: "text", text: "and cents" }, { type: "image" }], {}, 79),
    queued(cwd, "NOTIFICATION", { commandMode: "task-notification" }, 78),
    queued(cwd, "META", { isMeta: true }, 77),
    queued(cwd, "PLUGIN", { origin: { kind: "plugin", name: "isoplan" } }, 76),
    line.user(cwd, "Now run the tests", 75, id({ origin: { kind: "plugin", name: "isoplan" } })),
    line.user(cwd, "Isoplan: a note", 74, id({ origin: { kind: "plugin", name: "isoplan" } })),
    line.user(cwd, "<command-message>ship</command-message>\n<command-name>/ship</command-name>\n<command-args>it now</command-args>", 73, id(human)),
    line.user(cwd, "<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>", 72, id()),
  ]);
  expect(words(conversation)).toEqual([["owner", "wait, use euros"], ["owner", "and cents"], ["owner", "Now run the tests"], ["owner", "/ship it now"], ["owner", "/clear"]]);
});

test("in a session run from the floor, which names no origin, only what Isoplan didn't write passes", async () => {
  const floor = { entrypoint: "sdk-cli" };
  const { conversation } = await said((cwd) => [
    line.user(cwd, "Fix the refund", 60, id(floor)),
    line.user(cwd, "Isoplan: Sam sent a message", 59, id(floor)),
    // Its notes about a conflict that begin in another way: the office's own, and one that follows it.
    line.user(cwd, 'Possible conflict: src/cart.ts was also edited 3m ago by Kim\'s agent in their session "Vouchers".', 59, id(floor)),
    line.user(cwd, "Isoplan has compared the two since: Kim's agent changed the same lines of src/cart.ts as you.", 59, id(floor)),
    line.user(cwd, "<system-reminder>x</system-reminder>", 58, id(floor)),
    line.user(cwd, "<artifact-content-authored-by-others>x</artifact-content-authored-by-others>", 57, id(floor)),
    line.user(cwd, "<command-name>/compact</command-name>\n<command-args></command-args>", 56, id(floor)),
    // The owner's own words may begin with a tag.
    line.user(cwd, "<RefundButton> must stay disabled", 55, id(floor)),
    line.user(cwd, "<Foo> stays", 54, id({ origin: { kind: "plugin", name: "isoplan", asUser: true } })),
  ]);
  expect(words(conversation)).toEqual([["owner", "Fix the refund"], ["owner", "/compact"], ["owner", "<RefundButton> must stay disabled"], ["owner", "<Foo> stays"]]);
});

test("in the question dialog the questions are the agent's words and only what was picked or written is the owner's; another tool's result never is", async () => {
  const ask = (toolId: string, questions: object[], cwd: string, age: number) => ({ type: "assistant", uuid: `q${++n}`, cwd, timestamp: at(age), message: { content: [{ type: "tool_use", id: toolId, name: "AskUserQuestion", input: { questions } }] } });
  const { conversation } = await said((cwd) => [
    ask("d1", [{ question: "Which currency?", options: [{ label: "Euros", description: "As now" }] }], cwd, 50),
    { ...line.result(cwd, "d1", { questions: [], answers: { "Which currency?": "Euros" }, annotations: { "Which currency?": { notes: "but show cents" } } }, 49), uuid: "r1" },
    ask("d2", [{ question: "A?", options: [] }, { question: "B?", options: [] }], cwd, 48),
    { ...line.result(cwd, "d2", { answers: { "A?": "yes", "B?": "no" } }, 47), uuid: "r2" },
    ask("d3", [{ question: "C?", options: [] }], cwd, 46),
    { ...line.result(cwd, "d3", "The user declined", 45, true), uuid: "r3" },
    { ...line.result(cwd, "mcp", { answers: { "C?": "FORGED" } }, 44), uuid: "r4" },
  ]);
  expect(words(conversation)).toEqual([
    ["agent", "Which currency?\n- Euros: As now"],
    ["owner", "Euros\nbut show cents"],
    ["agent", "A?\n\nB?"],
    ["owner", "A?\nyes"],
    ["owner", "B?\nno"],
    ["agent", "C?"],
  ]);
  expect(conversation.said.filter((s) => s.id.startsWith("r2")).map((s) => [s.id, s.own])).toEqual([["r2:1", "yes"], ["r2:2", "no"]]);
});

test("what the owner writes as they turn a tool call down is theirs, the dialog's included; a call they turned down without a word says nothing", async () => {
  const { conversation } = await said((cwd) => [
    line.tool(cwd, "Bash", { command: "refund --auto" }, 50, id()),
    // As Claude Code 2.1.358 keeps it.
    { ...line.result(cwd, "x", "Error: The user doesn't want to proceed with this tool use.", 49, true), uuid: "no1", toolDenialKind: "user-rejected", userFeedback: "No, refunds must stay manual", holdsPersonsWords: true },
    { ...line.result(cwd, "y", "Error: The user doesn't want to proceed with this tool use.", 48, true), uuid: "no2", toolDenialKind: "user-rejected" },
    { type: "assistant", uuid: "ask", cwd, timestamp: at(47), message: { content: [{ type: "tool_use", id: "d", name: "AskUserQuestion", input: { questions: [{ question: "Which?", options: [] }] } }] } },
    { ...line.result(cwd, "d", "The user declined", 46, true), uuid: "no3", userFeedback: "Neither, wait for Sam" },
  ]);
  expect(words(conversation)).toEqual([["owner", "No, refunds must stay manual"], ["agent", "Which?"], ["owner", "Neither, wait for Sam"]]);
});

test("memory keeps the last ones and says from when it may lack some: a dropped one's time, or the first line of a read that began in the middle", async () => {
  const many = await said((cwd) => Array.from({ length: KEPT + 3 }, (_, i) => line.text(cwd, `t${i}`, 1000 - i, { uuid: `m${i}` })));
  expect(many.conversation.said).toHaveLength(KEPT);
  expect(many.conversation.said[0]!.text).toBe("t3");
  expect(many.conversation.missingUntil).toBe(NOW - 998 * 1000);

  const tail = await said((cwd) => [line.text(cwd, "x".repeat(3000), 90, id()), line.text(cwd, "late", 80, id()), line.text(cwd, "later", 79, id())], { tailBytes: 1500 });
  // The tail begins inside the first line, which is still read whole.
  expect(tail.conversation.missingUntil).toBe(NOW - 90 * 1000);
});

test("a subagent's transcript is never part of it, and what is written later is added once", async () => {
  const { home, cwd, file, source, conversation } = await said((cwd) => [line.text(cwd, "one", 40, { uuid: "one" })]);
  agent(home, "s1", "a1", { agentType: "x" }, [line.text(cwd, "SUBAGENT", 30, id())]);
  fs.appendFileSync(file, [line.text(cwd, "one", 40, { uuid: "one" }), line.text(cwd, "two", 20, { uuid: "two" })].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const next = (await source("s1", cwd)).conversation!;
  expect(words(next)).toEqual([["agent", "one"], ["agent", "two"]]);
  expect(words(conversation)).toEqual([["agent", "one"]]);
});
