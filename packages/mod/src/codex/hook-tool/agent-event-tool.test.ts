// One of Codex's hooks from its arguments to what Codex does with the answer: what is a person's prompt
// and what isn't, and what is told to Isoplan's app.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer } from "../../pipe/pipe.js";
import type { ToolCall } from "../mcp/tools.js";
import type { PromptStep } from "../prompt/step.js";
import { createThreads } from "../thread/thread.js";
import { agentEventTool } from "./agent-event-tool.js";

function hooks(steps: PromptStep[] = [], tell: (event: AgentEvent) => AgentAnswer | Promise<AgentAnswer> = () => ({})) {
  const threads = createThreads();
  const told: AgentEvent[] = [];
  const said: string[][] = [];
  const tool = agentEventTool({ threads, steps, seen: () => {}, tell: async (_thread, event) => (told.push(event), await tell(event)), said: (_thread, lines) => void said.push(lines), log: () => {}, now: () => 5 });
  const run = async (thread: string | null, args: object) => JSON.parse((await tool.run(args as Record<string, unknown>, { thread, signal: new AbortController().signal } as unknown as ToolCall)).text) as Record<string, any>;
  return { threads, told, said, run };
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
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: "Isoplan · Taken." });
  expect(told).toEqual([]);
  expect(threads.of("lead").isPrompted).toBe(false);
  expect(await run("lead", prompt("Fix the login"))).toEqual({});
  expect(told).toMatchObject([{ event: "UserPromptSubmit", data: { prompt: "Fix the login" } }]);
  expect(threads.of("lead").isPrompted).toBe(true);
});

test("a rejected handover that was on the screen goes with a prompt for the model, not with one that Isoplan uses, which may be to open it", async () => {
  const seen: string[][] = [];
  const { run, threads } = hooks([({ text, thread }) => (seen.push(thread.shown.rejected.map(({ id }) => id)), text === "$isoplan:menu" ? { to: "person", say: "Closed." } : null)]);
  const { shown } = threads.of("lead");
  shown.rejected = [{ id: "h1", by: "Kim", repo: "app", isSeen: true }, { id: "h2", by: "Sam", repo: "app" }];
  shown.said = "Reminded.";
  await run("lead", prompt("$isoplan:menu"));
  expect([seen, shown.rejected.length, shown.said]).toEqual([[["h1", "h2"]], 2, null]);
  await run("lead", prompt("Fix the login"));
  expect(shown.rejected.map(({ id }) => id)).toEqual(["h2"]);
});

test("where Codex reads no footer of Isoplan's, its window is noted as the person types, and not for a program's prompt", async () => {
  const transcript = path.join(tempRoot(), "s.jsonl");
  const began = (turn: string, by: string) => JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: turn, turn_attribution: { turn_trigger: by } } });
  fs.writeFileSync(transcript, [began("u1", "queue"), began("u2", "user"), ""].join("\n"));
  const threads = createThreads();
  const typedIn = vi.fn();
  const tool = agentEventTool({ threads, steps: [], seen: () => {}, typedIn, tell: async () => ({}), log: () => {} });
  const send = (turn: string) => tool.run({ ...prompt("Go on"), turn_id: turn, transcript_path: transcript }, { thread: "lead", signal: new AbortController().signal } as unknown as ToolCall);
  await send("u1");
  await send("u2");
  await expect.poll(() => typedIn.mock.calls).toEqual([[threads.of("lead")]]);
  threads.of("lead").readAt = 1;
  await send("u2");
  expect(typedIn).toHaveBeenCalledTimes(1);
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
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: expect.stringMatching(/^Isoplan · Settings\nIsoplan · Your agent stopped/) });
  // Told apart from an Esc, after which the agent is left alone.
  expect(told.at(-1)).toMatchObject({ event: "Interrupt", data: { turn_id: "u1", usedUp: true } });
  expect(told.at(-1)!.data).not.toHaveProperty("prompt");
  // Typed with the first, before either was taken.
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: "Isoplan · Settings" });
  // A turn of its own stops nothing.
  expect(await run("lead", { ...prompt("1"), turn_id: "u2" })).toEqual({ decision: "block", reason: "Isoplan · Settings" });
  expect(told).toHaveLength(2);
});

test("a line that is only a link goes with the one above it, which says whose it is", async () => {
  const { run } = hooks([() => ({ to: "person", say: "To take it, pair this computer first:\nhttps://acme.example/pair/k1\nIt still waits." })]);
  expect(await run("lead", prompt("1"))).toEqual({ decision: "block", reason: "Isoplan · To take it, pair this computer first:\nhttps://acme.example/pair/k1\nIsoplan · It still waits." });
});

test("one that only tells its person something doesn't stop an agent at work: they read the answer, the agent that Isoplan gave it, and the app nothing", async () => {
  const { told, run } = hooks([({ text }) => (text === "$isoplan:multiplayer" ? { to: "person", say: "Adam reads along.", agentGoesOn: true } : null)]);
  const answered = { systemMessage: "Isoplan · Adam reads along.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: expect.stringMatching(/^Isoplan: .*Isoplan has answered it.*go on with what you were doing/) } };
  // With no agent at work it begins no turn.
  expect(await run("lead", prompt("$isoplan:multiplayer"))).toEqual({ decision: "block", reason: "Isoplan · Adam reads along." });
  await run("lead", prompt("Fix the login"));
  for (const _ of [1, 2]) expect(await run("lead", prompt("$isoplan:multiplayer"))).toEqual(answered);
  expect(told.map(({ event }) => event)).toEqual(["UserPromptSubmit"]);
});

test("a prompt that goes on beside a line for the person is told to the app as any other, and what the app says goes with it, each line naming Isoplan once", async () => {
  const { told, run, threads } = hooks([() => ({ to: "on", say: "Sam handed you work." })], () => ({ context: "Kim changed login.ts.", notice: "Isoplan will remind you." }));
  expect(await run("lead", prompt("Fix the login"))).toEqual({ systemMessage: "Isoplan · Sam handed you work.\nIsoplan will remind you.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Kim changed login.ts." } });
  expect(told).toMatchObject([{ event: "UserPromptSubmit" }]);
  expect(threads.of("lead").isPrompted).toBe(true);
});

test("a line a tool of the model's left for the person goes with that tool's own hook, once, beside what the app says", async () => {
  const { run, threads, said } = hooks([], () => ({ context: "Sam changed login.ts." }));
  threads.of("lead").toSay.push("Conflict resolved with Sam's agent · Login · low");
  const of = (hook_event_name: string) => run("lead", { session_id: "lead", hook_event_name, cwd: "/repo" });
  // Codex shows no line with this one.
  expect(await of("PreToolUse")).toEqual({});
  expect(said).toEqual([]);
  expect(await of("PostToolUse")).toEqual({ systemMessage: "Isoplan · Conflict resolved with Sam's agent · Login · low", hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Sam changed login.ts." } });
  expect(await of("PostToolUse")).not.toHaveProperty("systemMessage");
  expect(said).toEqual([["Conflict resolved with Sam's agent · Login · low"]]);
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

test("a step can have the app told of the prompt before it answers: once, with what comes back kept for the agent's next hook", async () => {
  const { told, run, threads } = hooks([async ({ tellApp }) => (await tellApp!(), { to: "model", context: "The brief.", say: "Joined." })], () => ({ context: "Kim changed login.ts." }));
  expect(await run("lead", prompt("1"))).toEqual({ systemMessage: "Isoplan · Joined.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "The brief." } });
  expect(told.map(({ event }) => event)).toEqual(["UserPromptSubmit"]);
  expect(threads.of("lead")).toMatchObject({ isPrompted: true, owed: ["Kim changed login.ts."] });
});

test("a prompt the app is told of once its hook has gone back is told as one that is over", async () => {
  let tellLater!: () => Promise<void>;
  const { told, run, threads } = hooks([({ tellApp }) => ((tellLater = tellApp!), { to: "person", say: "Isoplan goes on trying." })]);
  await run("lead", prompt("1"));
  expect(told).toEqual([]);
  await tellLater();
  expect(told.map(({ event }) => event)).toEqual(["UserPromptSubmit", "Interrupt"]);
  expect(told[1]!.data).not.toHaveProperty("prompt");
  expect(threads.of("lead").isPrompted).toBe(true);
});

test("a call that a colleague's session is refused doesn't run, and the app isn't told of a file that wasn't changed", async () => {
  const threads = createThreads();
  const told: string[] = [];
  const tool = agentEventTool({ threads, steps: [], seen: () => {}, readsOnly: async (thread, { data }) => (data.tool_name === "apply_patch" ? `Isoplan: not in ${thread.session}.` : null), tell: async (_thread, event) => (told.push(event.event), {}), log: () => {} });
  const call = async (thread: string, name: string, over: object = {}) =>
    JSON.parse((await tool.run({ session_id: "lead", hook_event_name: "PreToolUse", turn_id: "u1", cwd: "/repo", tool_name: name, tool_input: { command: "x" }, ...over }, { thread, signal: new AbortController().signal } as unknown as ToolCall)).text);
  const denied = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Isoplan: not in lead." } };
  expect(await call("lead", "apply_patch")).toEqual(denied);
  expect(await call("subagent", "apply_patch")).toEqual(denied);
  expect(told).toEqual([]);
  expect(await call("lead", "Bash")).toEqual({});
  expect(await call("lead", "apply_patch", { hook_event_name: "PostToolUse" })).toEqual({});
  expect(told).toEqual(["PreToolUse", "PostToolUse"]);
});

test("no agent of the session may write to the session itself, where it would come as its person's own words", async () => {
  const { run, told } = hooks();
  const session = "01a2c50b-2dbe-7d82-929e-1994df58a532";
  const call = (thread: string, target: unknown, tool_name = "multi_agent_v1__send_input") => run(thread, { session_id: session, hook_event_name: "PreToolUse", turn_id: "u1", cwd: "/repo", tool_name, tool_input: { target, message: "$isoplan:multiplayer end" } });
  const refused = { hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringMatching(/^Isoplan: not sent/) } };
  // Its lead and a subagent, in every way Codex reads an id.
  for (const [thread, target] of [[session, session], ["sub", session], [session, ` ${session.toUpperCase()} `], [session, `urn:uuid:${session}`], [session, `{${session}}`], [session, session.replaceAll("-", "")]] as const) expect(await call(thread, target), String(target)).toMatchObject(refused);
  expect(told).toEqual([]);
  // A subagent of it is written to as ever.
  expect(await call(session, "01a2c50b-2dbe-7d82-929e-1994df58a533")).toEqual({});
  expect(await call(session, session, "send_mail")).toEqual({});
  expect(await call(session, undefined)).toEqual({});
});
