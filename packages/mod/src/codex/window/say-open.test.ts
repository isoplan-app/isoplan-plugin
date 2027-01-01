// The app's question whether a session's window is open, and the answer to it over a real pipe.

import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { readPipeInfo } from "../../pipe/pipe.js";
import { createPipeServer, type PipeServer } from "../../pipe/server.js";
import { createAskApp } from "../runner-link/ask-app.js";
import { createThreads } from "../thread/thread.js";
import { createSayOpen } from "./say-open.js";

let server: PipeServer | null = null;
afterEach(async () => {
  await server?.close();
});

test("an open window is said, and where that can't be told nothing is", async () => {
  const claudeDir = tempRoot();
  const asked: string[] = [];
  server = await createPipeServer({ claudeDir, onChange: () => {}, ask: async () => ({ text: "" }), log: (text) => void asked.push(text) });
  const info = await readPipeInfo(claudeDir);
  const log: string[] = [];
  const sent: object[] = [];
  const reach = createAskApp(async () => info);
  let at: number | null = 5;
  const looked: string[] = [];
  const say = createSayOpen({ askApp: (message, answersWith, signal) => (sent.push(message), reach(message, answersWith, signal)), openAt: async ({ id }) => (looked.push(id), at), log: (text) => void log.push(text) });
  const thread = createThreads().of("s1");
  say(thread, { type: "connection", connected: true });
  say(thread, { type: "is-window-open" });
  await expect.poll(() => sent).toEqual([{ type: "agent-window", source: "codex", session: "s1", at: 5 }]);
  at = null;
  say(thread, { type: "is-window-open" });
  await expect.poll(() => looked).toEqual(["s1", "s1"]);
  expect([sent.length, log]).toEqual([1, []]);
});
