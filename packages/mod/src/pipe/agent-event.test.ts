// A coding agent's hook events on the runner's pipe (isoplan-app#489), on a real pipe with a name of
// its own, in a throwaway config folder.

import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { openPipe, readPipeInfo, writeLine, type AgentAnswerToGive, type PipeAgentEvent } from "./pipe.js";
import { createPipeServer, type PipeServerOptions } from "./server.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const at = 1766570400000;
const inTurn = { transcript_path: null, cwd: "C:/w/shop", model: "gpt-6-sol", turn_id: "turn-1", permission_mode: "default" };
const prompt: AgentEvent = { source: "codex", session: "t1", thread: "t1", event: "UserPromptSubmit", at, data: { ...inTurn, prompt: "Fix the cart" } };
const subagentsEdit: AgentEvent = { source: "codex", session: "t1", thread: "t2", event: "PreToolUse", at, data: { ...inTurn, tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** End Patch" }, tool_use_id: "c1" } };

/** A runner's end, and one-message connections to it, each with the lines that came back before it closed. */
async function runner(options: Partial<PipeServerOptions>) {
  const claudeDir = path.join(tempRoot(), "claude");
  const logged: string[] = [];
  const server = await createPipeServer({ claudeDir, onChange: () => {}, ask: async () => ({ text: "" }), log: (text) => void logged.push(text), ...options });
  closing.push(() => server.close());
  const info = (await readPipeInfo(claudeDir))!;
  const connect = async (message: object) => {
    const got: unknown[] = [];
    const socket = (await openPipe(info, (line) => void got.push(line)))!;
    const closed = new Promise<unknown[]>((resolve) => socket.on("close", () => resolve(got)));
    writeLine(socket, { v: 1, token: info.token, ...message });
    return { socket, closed };
  };
  return {
    server,
    logged,
    connect,
    said: async (event: object) => (await connect({ type: "agent-event", ...event })).closed,
    hello: async (session: string, source?: string) => {
      const c = await connect({ type: "hello", session, ...(source && { source }), cwd: "C:/w/shop", since: 1, messages: false, root: "C:/p", version: "0.28.2" });
      return c;
    },
  };
}

test("a session's hello names the coding agent it runs in, and one that names none is Claude Code's; one of an agent the runner doesn't know registers nothing", async () => {
  const { server, hello } = await runner({});
  await hello("t1", "codex");
  await hello("s1");
  await expect.poll(() => server.all().map((h) => [h.session, h.source])).toEqual([["t1", "codex"], ["s1", "claude-code"]]);
  await (await hello("x1", "an-agent-from-later")).closed;
  expect(server.hooked("x1")).toBeNull();
});

test("an event of a registered session is taken from any process with the token, its subagents' too, and answered with what goes back into the agent", async () => {
  const taken: AgentEvent[] = [];
  const answers: AgentAnswerToGive[] = [{ context: "Read the brief.", notice: "Handover taken" }, {}];
  const { server, hello, said } = await runner({ agentEvent: async (event) => (taken.push(event), answers.shift()!) });
  await hello("t1", "codex");
  await expect.poll(() => server.hooked("t1")).not.toBeNull();
  expect(await said(prompt)).toEqual([{ type: "agent-answer", context: "Read the brief.", notice: "Handover taken" }]);
  expect(await said(subagentsEdit)).toEqual([{ type: "agent-answer" }]);
  // As the agent sent them: the pipe's own fields, its token among them, go no further.
  expect(taken).toEqual([prompt, subagentsEdit]);
});

test("an event isn't taken for a session that isn't registered, or that is another agent's: its sender is told, so it can say hello and send it again", async () => {
  const taken: AgentEvent[] = [];
  const { server, hello, said } = await runner({ agentEvent: async (event) => (taken.push(event), {}) });
  expect(await said(prompt)).toEqual([{ type: "agent-answer", unregistered: true }]);
  await hello("t1");
  await expect.poll(() => server.hooked("t1")).not.toBeNull();
  expect(await said(prompt)).toEqual([{ type: "agent-answer", unregistered: true }]);
  expect(taken).toEqual([]);
});

test("an event without the token, malformed, or to a runner that takes none closes the connection with no answer", async () => {
  const taken: AgentEvent[] = [];
  const { server, hello, said } = await runner({ agentEvent: async (event) => (taken.push(event), {}) });
  await hello("t1", "codex");
  await expect.poll(() => server.hooked("t1")).not.toBeNull();
  const bad: Record<keyof AgentEvent | "token", unknown> = { token: "0".repeat(64), source: "an-agent-from-later", session: "../t1", thread: "", event: "SessionEnd", at: "now", data: [], forkedFrom: { sessions: "t0", isAll: true } };
  for (const [field, value] of Object.entries(bad)) expect([field, await said({ ...prompt, [field]: value })]).toEqual([field, []]);
  expect(taken).toEqual([]);

  const older = await runner({});
  await older.hello("t1", "codex");
  await expect.poll(() => older.server.hooked("t1")).not.toBeNull();
  expect(await older.said(prompt)).toEqual([]);
});

test("one that fails is logged and answered with nothing for the agent", async () => {
  const { server, hello, said, logged } = await runner({ agentEvent: async () => Promise.reject(new Error("no such folder")) });
  await hello("t1", "codex");
  await expect.poll(() => server.hooked("t1")).not.toBeNull();
  expect(await said(prompt)).toEqual([{ type: "agent-answer" }]);
  expect(logged).toEqual(["couldn't take a UserPromptSubmit of t1: no such folder"]);
});

test("what an answer carries counts as shown only once its line was written to the process that asked", async () => {
  const shown: boolean[] = [];
  let goOn = () => {};
  const waited = new Promise<void>((r) => (goOn = r));
  const { server, hello, said, connect } = await runner({
    agentEvent: async (event) => {
      if (event.thread === "t2") await waited;
      return { context: "A note.", shown: (written) => void shown.push(written) };
    },
  });
  await hello("t1", "codex");
  await expect.poll(() => server.hooked("t1")).not.toBeNull();
  await said(prompt);
  await expect.poll(() => shown).toEqual([true]);
  // The hook ran out of time and its process went before the answer came.
  const gone = await connect({ type: "agent-event", ...subagentsEdit } satisfies Omit<PipeAgentEvent, "v" | "token">);
  await new Promise((r) => setTimeout(r, 100));
  gone.socket.destroy();
  await gone.closed;
  await new Promise((r) => setTimeout(r, 100));
  goOn();
  await expect.poll(() => shown).toEqual([true, false]);
});
