// What a coding agent shows at a session's footer, that its window is open, its asking for its notes, and
// what its tools ask about its session, on the runner's pipe: taken as its hooks' events are
// (agent-event.test.ts).

import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { openPipe, readPipeInfo, writeLine } from "./pipe.js";
import { createPipeServer, type PipeServerOptions } from "./server.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const footer = { type: "agent-footer", source: "codex", session: "t1", name: "Fix the cart", contextWindow: 258400, used: true, at: 1766570400000 };
const open = { type: "agent-window", source: "codex", session: "t1", at: 1766570400000 };
const notes = { type: "agent-notes", source: "codex", session: "t1", thread: "t2" };
const session = { type: "agent-session", source: "codex", session: "t1" };
const about = { folder: "C:/w/shop", editedFiles: ["C:/w/shop/cart.ts"], isNew: false, hasTurns: true, officesTake: { "wss://acme.example/data-layer": true, "wss://old.example/data-layer": null } };

async function runner(options: Partial<PipeServerOptions>) {
  const claudeDir = path.join(tempRoot(), "claude");
  const server = await createPipeServer({ claudeDir, onChange: () => {}, ask: async () => ({ text: "" }), log: () => {}, ...options });
  closing.push(() => server.close());
  const info = (await readPipeInfo(claudeDir))!;
  const send = async (message: object) => {
    const got: unknown[] = [];
    const socket = (await openPipe(info, (line) => void got.push(line)))!;
    const closed = new Promise<unknown[]>((resolve) => socket.on("close", () => resolve(got)));
    writeLine(socket, { v: 1, token: info.token, ...message });
    return { closed };
  };
  return {
    said: async (message: object) => (await send(message)).closed,
    async hello(source: string) {
      await send({ type: "hello", session: "t1", source, cwd: "C:/w/shop", since: 1, messages: false, root: "C:/p", version: "1.0.0" });
      await expect.poll(() => server.hooked("t1")).not.toBeNull();
    },
  };
}

test("each is taken for a session registered as that agent's, and their sender is told when it isn't", async () => {
  const taken: unknown[] = [];
  const r = await runner({ agentFooter: async (read) => (taken.push(read), {}), agentWindow: async (window) => (taken.push(window), {}), agentNotes: async (asked) => (taken.push(asked), { context: "A note" }) });
  expect(await r.said(open)).toEqual([{ type: "agent-answer", unregistered: true }]);
  expect(await r.said(footer)).toEqual([{ type: "agent-answer", unregistered: true }]);
  expect(await r.said(notes)).toEqual([{ type: "agent-answer", unregistered: true }]);
  await r.hello("codex");
  expect(await r.said({ ...footer, name: null, contextWindow: null })).toEqual([{ type: "agent-answer" }]);
  expect(await r.said({ ...footer, ready: true, promptAt: 1766570300000, parent: 4711 })).toEqual([{ type: "agent-answer" }]);
  expect(await r.said(notes)).toEqual([{ type: "agent-answer", context: "A note" }]);
  expect(await r.said(open)).toEqual([{ type: "agent-answer" }]);
  expect(taken).toEqual([
    { source: "codex", session: "t1", name: null, contextWindow: null, used: true, at: footer.at },
    { source: "codex", session: "t1", name: "Fix the cart", contextWindow: 258400, used: true, ready: true, promptAt: 1766570300000, parent: 4711, at: footer.at },
    { source: "codex", session: "t1", thread: "t2" },
    { source: "codex", session: "t1", at: open.at },
  ]);
});

test("what is known of a session goes only to a sender that names it as the agent it is registered as; one that can't be told is answered without it", async () => {
  const r = await runner({ agentSession: async (id) => (id === "t1" ? about : Promise.reject(new Error("no such session"))) });
  expect(await r.said(session)).toEqual([{ type: "agent-answer", unregistered: true }]);
  await r.hello("codex");
  expect(await r.said(session)).toEqual([{ type: "agent-answer", about }]);
  expect(await r.said({ ...session, source: "claude-code" })).toEqual([{ type: "agent-answer", unregistered: true }]);
  for (const [field, value] of Object.entries({ token: "0".repeat(64), source: "x", session: "../t1" })) expect([field, await r.said({ ...session, [field]: value })]).toEqual([field, []]);
  const failing = await runner({ agentSession: () => Promise.reject(new Error("no config")) });
  await failing.hello("codex");
  expect(await failing.said(session)).toEqual([{ type: "agent-answer" }]);
});

test("one without the token, malformed, or to a runner that takes none closes the connection with no answer", async () => {
  const taken: unknown[] = [];
  const r = await runner({ agentFooter: async (read) => (taken.push(read), {}), agentWindow: async (window) => (taken.push(window), {}), agentNotes: async (asked) => (taken.push(asked), {}) });
  await r.hello("codex");
  for (const [field, value] of Object.entries({ token: "0".repeat(64), source: "an-agent-from-later", session: "../t1", name: 3, contextWindow: "big", used: "yes", ready: "yes", promptAt: "now", parent: "me", at: "now" })) expect([field, await r.said({ ...footer, [field]: value })]).toEqual([field, []]);
  for (const [field, value] of Object.entries({ token: "0".repeat(64), source: "x", session: "../t1", at: "now" })) expect([field, await r.said({ ...open, [field]: value })]).toEqual([field, []]);
  for (const [field, value] of Object.entries({ token: "0".repeat(64), source: "x", session: "", thread: "../t2" })) expect([field, await r.said({ ...notes, [field]: value })]).toEqual([field, []]);
  expect(taken).toEqual([]);
  const older = await runner({});
  await older.hello("codex");
  expect(await older.said(footer)).toEqual([]);
});
