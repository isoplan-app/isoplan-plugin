// One of Codex's hooks from its arguments to what Codex does with the answer: what is a person's prompt
// and what isn't, and what is told to Isoplan's app.

import { expect, test, vi } from "vitest";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer } from "../../pipe/pipe.js";
import type { ToolCall } from "../mcp/tools.js";
import type { PromptStep } from "../prompt/step.js";
import { createThreads } from "../thread/thread.js";
import { agentEventTool } from "./agent-event-tool.js";

function hooks(steps: PromptStep[] = [], tell: (event: AgentEvent) => AgentAnswer | Promise<AgentAnswer> = () => ({})) {
  const threads = createThreads();
  const told: AgentEvent[] = [];
  const tool = agentEventTool({ threads, steps, seen: () => {}, tell: async (_thread, event) => (told.push(event), await tell(event)), log: () => {}, now: () => 5 });
  const run = async (thread: string | null, args: object) => JSON.parse((await tool.run(args as Record<string, unknown>, { thread, signal: new AbortController().signal } as unknown as ToolCall)).text) as Record<string, any>;
  return { threads, told, run };
}

const prompt = (text: string, session = "lead") => ({ session_id: session, hook_event_name: "UserPromptSubmit", turn_id: "u1", cwd: "/repo", prompt: text });

test("an event goes to the app under its own names, and only its session, thread and kind are moved out of it", async () => {
  const { told, run, threads } = hooks();
  await run("lead", { session_id: "lead", hook_event_name: "PostToolUse", cwd: "/repo/sub", tool_name: "Bash", tool_input: { command: "ls" } });
  expect(told).toEqual([{ source: "codex", session: "lead", thread: "lead", at: 5, event: "PostToolUse", data: { cwd: "/repo/sub", tool_name: "Bash", tool_input: { command: "ls" } } }]);
  // A tool call's folder isn't the session's.
  expect(threads.of("lead").folder).toBeNull();
});

test("a prompt Isoplan uses never reaches the model, and the app isn't told a turn began", async () => {
  const { told, run, threads } = hooks([({ text }) => (text === "1" ? { to: "person", say: "Taken." } : null)]);
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: "Taken." });
  expect(told).toEqual([]);
  expect(threads.of("lead").isPrompted).toBe(false);
  expect(await run("lead", prompt("Fix the login"))).toEqual({});
  expect(told).toMatchObject([{ event: "UserPromptSubmit", data: { prompt: "Fix the login" } }]);
  expect(threads.of("lead").isPrompted).toBe(true);
});

test("a first prompt stopped with Esc while Isoplan has it is no turn for the app; the end of one the model has is told, whatever stopped it", async () => {
  let stop = () => {};
  const { told, run } = hooks([({ text }) => (text === "1" ? new Promise((resolve) => (stop = () => resolve({ to: "person", say: "Not taken." }))) : null)]);
  const taking = run("lead", prompt("1"));
  const esc = { session_id: "lead", hook_event_name: "Interrupt", turn_id: "u1", cwd: "/repo" };
  expect(await run("lead", esc)).toEqual({});
  stop();
  await taking;
  expect(await run("lead", esc)).toEqual({});
  expect(told).toEqual([]);
  await run("lead", { ...prompt("Fix the login"), turn_id: "u2" });
  // Typed while the agent works, it is of the same turn, which Esc ends.
  const again = run("lead", { ...prompt("1"), turn_id: "u2" });
  await run("lead", { ...esc, turn_id: "u2" });
  stop();
  await again;
  expect(told.map(({ event }) => event)).toEqual(["UserPromptSubmit", "Interrupt"]);
});

test("a prompt that goes on with something for the model gives it to the model alone, and the line to the person alone", async () => {
  const { told, run } = hooks([() => ({ to: "model", context: "THE BRIEF", say: "Took Sam's handover." })]);
  expect(await run("lead", prompt("$isoplan:take ABCD-EFGH"))).toEqual({ systemMessage: "Isoplan · Took Sam's handover.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "THE BRIEF" } });
  expect(told).toEqual([]);
});

test("a prompt used up while the agent works ends its turn, as Codex does then: the person and the app are told so, once", async () => {
  const { told, run } = hooks([({ text }) => (text === "1" ? { to: "person", say: "Settings" } : null)]);
  await run("lead", prompt("Fix the login"));
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: expect.stringMatching(/^Settings\nYour agent stopped/) });
  expect(told.at(-1)).toMatchObject({ event: "Interrupt", data: { turn_id: "u1" } });
  expect(told.at(-1)!.data).not.toHaveProperty("prompt");
  // Typed with the first, before either was taken.
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: "Settings" });
  // A turn of its own stops nothing.
  expect(await run("lead", { ...prompt("1"), turn_id: "u2" })).toEqual({ decision: "block", reason: "Settings" });
  expect(told).toHaveLength(2);
});

test("a prompt that goes on beside a line for the person is told to the app as any other, and what the app says goes with it, each line naming Isoplan once", async () => {
  const { told, run, threads } = hooks([() => ({ to: "on", say: "Sam handed you work." })], () => ({ context: "Kim changed login.ts.", notice: "Isoplan will remind you." }));
  expect(await run("lead", prompt("Fix the login"))).toEqual({ systemMessage: "Isoplan · Sam handed you work.\nIsoplan will remind you.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Kim changed login.ts." } });
  expect(told).toMatchObject([{ event: "UserPromptSubmit" }]);
  expect(threads.of("lead").isPrompted).toBe(true);
});

test("a line a tool of the model's left for the person goes with that tool's own hook, once, beside what the app says", async () => {
  const { run, threads } = hooks([], () => ({ context: "Sam changed login.ts." }));
  threads.of("lead").toSay.push("Conflict resolved with Sam's agent · Login · low");
  const of = (hook_event_name: string) => run("lead", { session_id: "lead", hook_event_name, cwd: "/repo" });
  // Codex shows no line with this one.
  expect(await of("PreToolUse")).toEqual({});
  expect(await of("PostToolUse")).toEqual({ systemMessage: "Isoplan · Conflict resolved with Sam's agent · Login · low", hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Sam changed login.ts." } });
  expect(await of("PostToolUse")).not.toHaveProperty("systemMessage");
});

test("what a model tells its subagent is never taken for the person's: it picks nothing and confirms nothing", async () => {
  const step = vi.fn(() => ({ to: "person", say: "Changed." }) as const);
  const { told, run } = hooks([step]);
  expect(await run("agent", prompt("1"))).toEqual({});
  expect(step).not.toHaveBeenCalled();
  expect(told).toMatchObject([{ session: "lead", thread: "agent" }]);
});

test("the app's note goes to the model, its hold keeps the turn going, and neither goes where Codex has no place for it", async () => {
  const { run } = hooks([], ({ event }) => (event === "Stop" ? { hold: "Sam changed login.ts.", notice: "1 conflict" } : { context: "Sam changed login.ts." }));
  const of = (hook_event_name: string) => run("lead", { session_id: "lead", hook_event_name, cwd: "/repo" });
  expect(await of("PostToolUse")).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Sam changed login.ts." } });
  expect(await of("Stop")).toEqual({ decision: "block", reason: "Sam changed login.ts.", systemMessage: "Isoplan · 1 conflict" });
  expect(await of("PreToolUse")).toEqual({});
});

test("no hook ever fails: one with nothing of a hook in it, and one Isoplan breaks on, answer nothing", async () => {
  const { run, told } = hooks([], () => Promise.reject(new Error("broken")));
  expect(await run(null, prompt("hello"))).toEqual({});
  expect(await run("lead", {})).toEqual({});
  expect(await run("lead", { ...prompt("hello"), hook_event_name: "SomethingNew" })).toEqual({});
  expect(told).toEqual([]);
  expect(await run("lead", prompt("hello"))).toEqual({});
});
