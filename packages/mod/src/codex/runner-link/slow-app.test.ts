// What a Codex session's hooks cost when Isoplan's app is slow, hangs or is away for long: Codex holds the
// agent up while a hook runs, and three run for every tool call.

import net from "node:net";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { tempRoot } from "../../data-layer/fixture.js";
import { newToken, pipeAddress, preparePipe, proofOf, readLines, writeLine, writePipeInfo } from "../../pipe/pipe.js";
import { createThreads, type Thread } from "../thread/thread.js";
import { createAppSilence } from "./app-silence.js";
import { createAskApp } from "./ask-app.js";
import { createEvents } from "./events.js";
import { createFindApp } from "./takes-codex.js";

vi.setConfig({ testTimeout: 20000 });

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

type Said = { type?: string; event?: string; data?: { tool_use_id?: string } };

/** An app whose every answer is the test's to give: `take` gets each message after the token was proved, with its connection. */
async function app(take: (message: Said, socket: net.Socket) => void, claudeDir = tempRoot()) {
  const address = pipeAddress(claudeDir);
  const token = newToken();
  await preparePipe(address);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket.on("error", () => {}));
    readLines(socket, (line) => {
      const message = line as Said & { nonce?: string };
      if (message.type === "hi") return writeLine(socket, { type: "proof", proof: proofOf(token, message.nonce!) });
      take(message, socket);
    });
  });
  await new Promise<void>((resolve) => server.listen(address, resolve));
  await writePipeInfo(claudeDir, { address, token });
  closing.push(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return claudeDir;
}

function hooksOf(claudeDir: string, { answerMs = 5000, silentMs = 5000 } = {}) {
  const said: string[] = [];
  const silent: boolean[] = [];
  const silence = createAppSilence({ afterMs: silentMs, changed: (is) => void silent.push(is), log: (text) => void said.push(text) });
  const findApp = createFindApp(claudeDir, silence);
  const askApp = createAskApp(async () => {
    const found = await findApp();
    return found === "too-old" ? null : found;
  }, silence);
  const events = createEvents({ askApp, silence, connected: async () => true, parts: { goesOn: "", rest: "" }, answerMs, retryMs: 50, log: (text) => void said.push(text) });
  closing.push(events.stop);
  const thread: Thread = Object.assign(createThreads().of("t1"), { folder: "/repo" });
  let at = 0;
  const tell = async (event: string, id: string) => {
    const began = performance.now();
    const answer = await events.tell(thread, { source: "codex", session: "t1", thread: "t1", event, at: ++at, data: { cwd: "/repo", tool_use_id: id } } as unknown as AgentEvent);
    return { answer, ms: performance.now() - began };
  };
  return { tell, thread, said, silent };
}

test("a hook goes back with the app's answer, without waiting for the connection to close", async () => {
  // Windows takes some 60 ms to close a pipe once the app has ended it; this one never closes it.
  const claudeDir = await app((message, socket) => writeLine(socket, { type: "agent-answer", ...(message.event === "PostToolUse" && { context: "Sam changed this too." }) }));
  const { tell } = hooksOf(claudeDir);
  const { answer, ms } = await tell("PostToolUse", "1");
  expect(answer).toEqual({ context: "Sam changed this too." });
  expect(ms).toBeLessThan(2000);
});

test("an app that hangs holds up one hook, not every one, and is said to; what happened meanwhile is told once it answers", async () => {
  const waiting: (() => void)[] = [];
  let isHanging = true;
  const told: string[] = [];
  const claudeDir = await app((message, socket) => {
    const answer = () => {
      if (message.event) told.push(message.data!.tool_use_id!);
      writeLine(socket, { type: "agent-answer" });
      socket.end();
    };
    if (isHanging && message.event) waiting.push(answer);
    else answer();
  });
  const { tell, silent } = hooksOf(claudeDir, { answerMs: 600, silentMs: 300 });
  expect((await tell("PreToolUse", "0")).ms).toBeGreaterThan(500);
  expect(silent).toEqual([true]);
  let held = 0;
  for (let i = 1; i <= 8; i++) held += (await tell("PreToolUse", String(i))).ms;
  expect(held).toBeLessThan(2000);
  isHanging = false;
  for (const answer of waiting) answer();
  await expect.poll(() => new Set(told).size, { timeout: 10000 }).toBe(9);
  expect(silent.at(-1)).toBe(false);
  expect((await tell("PreToolUse", "9")).ms).toBeLessThan(500);
  expect([...new Set(told)]).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
});

test("while the app is away for long, what says which files the agent changed is kept the longest, and a loss is logged", async () => {
  const claudeDir = tempRoot();
  const { tell, said } = hooksOf(claudeDir);
  const lost = () => said.filter((text) => text.includes("isn't reported"));
  for (let i = 0; i < 300; i++) for (const event of ["PreToolUse", "PostToolUse", "PostModelRequest"]) await tell(event, `${event}-${i}`);
  expect(lost()).toEqual([]);
  for (let i = 300; i < 600; i++) await tell("PreToolUse", `PreToolUse-${i}`);
  expect(lost()).toHaveLength(1);
  const told: string[] = [];
  await app((message, socket) => {
    if (message.event) told.push(message.data!.tool_use_id!);
    writeLine(socket, { type: "agent-answer" });
    socket.end();
  }, claudeDir);
  await expect.poll(() => told.length, { timeout: 15000 }).toBe(500);
  expect(told).toEqual(Array.from({ length: 500 }, (_, i) => `PreToolUse-${i + 100}`));
});
