// Isoplan's MCP server as Codex talks to it: one message at a time in, and everything it sends back.

import { expect, test, vi } from "vitest";
import type { Tool } from "./tools.js";
import { createMcpServer } from "./server.js";

type Message = { id?: number; method?: string; params?: any; result?: any; error?: { code: number } };

const tool = (name: string, run: Tool["run"], more: Partial<Tool> = {}): Tool => ({ name, description: name, inputSchema: { type: "object" }, run, ...more });

const LEASE = { extensions: { "codex/connection-lease": {} }, elicitation: { form: {} } };

function server(tools: Tool[] = [], capabilities: object = LEASE) {
  const sent: Message[] = [];
  const onSession = vi.fn();
  const s = createMcpServer({
    version: "1.2.3",
    tools,
    resources: [{ uri: "ui://isoplan/footer", name: "Isoplan", mimeType: "application/json", read: () => "null" }],
    answerMaxBytes: 300,
    send: (message) => void sent.push(message as Message),
    onSession,
    log: () => {},
  });
  const take = (message: Message) => s.take({ jsonrpc: "2.0", ...message });
  take({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities, clientInfo: { name: "codex-mcp-client", version: "0.180.0" } } });
  const answerTo = async (id: number) => {
    await expect.poll(() => sent.some((m) => m.id === id && !m.method)).toBe(true);
    return sent.find((m) => m.id === id && !m.method)!;
  };
  return { sent, onSession, take, answerTo, stop: s.stop };
}

test("Codex is answered before anything that lasts is begun, and the copy that only lists the tools begins nothing", async () => {
  const s = server();
  expect(s.sent).toMatchObject([{ id: 1, result: { protocolVersion: "2025-06-18", serverInfo: { name: "isoplan" } } }]);
  expect(s.onSession).not.toHaveBeenCalled();
  s.take({ method: "notifications/initialized" });
  expect(s.onSession).toHaveBeenCalledWith({ version: "0.180.0", isSessions: true, showsForms: true });

  // A second window's server on Codex's background server has no lease either: it is known by what it is asked.
  const second = server([], { elicitation: { form: {} } });
  second.take({ method: "notifications/initialized" });
  second.take({ id: 2, method: "resources/read", params: { uri: "ui://isoplan/footer" } });
  second.take({ id: 3, method: "resources/read", params: { uri: "ui://isoplan/footer" } });
  await vi.waitFor(() => expect(second.onSession).toHaveBeenCalledTimes(1));

  const spare = server([], { elicitation: { form: {} } });
  spare.take({ method: "notifications/initialized" });
  spare.take({ id: 2, method: "tools/list" });
  expect(spare.sent.at(-1)).toMatchObject({ id: 2, result: { tools: [] } });
  await new Promise((resolve) => setImmediate(resolve));
  expect(spare.onSession).not.toHaveBeenCalled();
});

test("server/discover is refused at once, so each session keeps a server of its own", () => {
  const s = server();
  s.take({ id: 2, method: "server/discover" });
  expect(s.sent.at(-1)).toMatchObject({ id: 2, error: { code: -32601 } });
});

test("a tool that is Codex's own is kept from the model, and refuses it; the hook's call has no callId", async () => {
  const run = vi.fn(async () => ({ text: "{}" }));
  const s = server([tool("agent_event", run, { isCodexsOwn: true })]);
  s.take({ id: 2, method: "tools/list" });
  expect(s.sent.at(-1)!.result.tools[0]._meta).toEqual({ ui: { visibility: ["app"] } });
  s.take({ id: 3, method: "tools/call", params: { name: "agent_event", arguments: {}, _meta: { threadId: "t1", callId: "exec-1" } } });
  expect((await s.answerTo(3)).result.isError).toBe(true);
  expect(run).not.toHaveBeenCalled();
  s.take({ id: 4, method: "tools/call", params: { name: "agent_event", arguments: { a: 1 }, _meta: { threadId: "t1" } } });
  expect((await s.answerTo(4)).result).toEqual({ content: [{ type: "text", text: "{}" }] });
  expect(run.mock.calls[0]).toMatchObject([{ a: 1 }, { thread: "t1" }]);
});

test("a call that is stopped gets no answer, and the menu it opened is taken away; another goes on", async () => {
  let seen: unknown;
  const menu = tool("menu", async (_args, { forms }) => {
    seen = await forms.ask({ message: "Settings", asks: { title: "Open", choices: [{ value: "repos", label: "Repos" }] } });
    return { text: "done" };
  });
  const s = server([menu, tool("other", async () => ({ text: "still here" }))]);
  s.take({ id: 2, method: "tools/call", params: { name: "menu" } });
  const form = s.sent.find((m) => m.method === "elicitation/create")!;
  expect(form.params.requestedSchema).toMatchObject({ required: ["pick"], properties: { pick: { oneOf: [{ const: "repos", title: "Repos" }] } } });
  s.take({ method: "notifications/cancelled", params: { requestId: 2 } });
  await vi.waitFor(() => expect(seen).toEqual({ did: "closed" }));
  expect(s.sent.at(-1)).toMatchObject({ method: "notifications/cancelled", params: { requestId: form.id } });
  s.take({ id: 3, method: "tools/call", params: { name: "other" } });
  expect((await s.answerTo(3)).result.content[0].text).toBe("still here");
  expect(s.sent.some((m) => m.id === 2 && !m.method)).toBe(false);
});

test("a tool that fails is told to the model as a failure, and what Codex asks next is answered all the same", async () => {
  const s = server([tool("broken", () => Promise.reject(new Error("git isn't there")))]);
  s.take({ id: 2, method: "tools/call", params: { name: "broken" } });
  expect((await s.answerTo(2)).result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("git isn't there") }] });
  s.take({ id: 3, method: "tools/call", params: { name: "none such" } });
  expect((await s.answerTo(3)).error!.code).toBe(-32602);
  s.take({ id: 4, method: "ping" });
  expect((await s.answerTo(4)).result).toEqual({});
});

test("an answer too long for Codex is cut at its end, says so, and never in the middle of a character", async () => {
  const s = server([tool("long", async () => ({ text: "Résumé 張 ".repeat(200) }))]);
  s.take({ id: 2, method: "tools/call", params: { name: "long" } });
  const { text } = (await s.answerTo(2)).result.content[0];
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(300);
  expect(text).toMatch(/^Résumé 張 .*\n\n\[Isoplan cut this here: \d+ more characters didn't fit\.\]$/s);
  expect(text).not.toContain("�");
});
