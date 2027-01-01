// Isoplan's MCP server for one Codex session: what Codex asks, and what it is answered. Codex starts one
// for each session's lead and for each subagent, so nothing is kept here that another would need: what is
// known of a session is with Isoplan's app on this computer (runner-link/).
//
// - It answers who it is and what it offers before anything else is done: Codex gives up on a footer whose
//   server hasn't answered in five seconds. What takes longer starts once Codex is satisfied (`onSession`).
// - `server/discover` is refused at once. A server that answers it is shared between sessions, and it is
//   asked before `initialize`, so an answer that is late is a session that opens late.
// - Tool calls run side by side. One Codex calls off (the person stopped the turn, or its hook's time was
//   up) is aborted and gets no answer, as MCP wants it.

import { codexClient, type CodexClient } from "./codex-client.js";
import { cutAnswer } from "./cut-answer.js";
import { createForms } from "./forms.js";
import { incoming, INTERNAL_ERROR, INVALID_PARAMS, isObject, METHOD_NOT_FOUND, RpcFailure, type RpcId, type RpcRequest } from "./json-rpc.js";
import { createRequests } from "./requests.js";
import type { Resource } from "./resources.js";
import { listed, type Tool, type ToolAnswer } from "./tools.js";

export interface McpServerOptions {
  /** The plugin's. */
  version: string;
  tools: readonly Tool[];
  resources: readonly Resource[];
  /** The most a tool answers the model with, in bytes. */
  answerMaxBytes: number;
  send(message: object): void;
  /** This server is a session's own, and Codex has been answered: the time for what lasts. Called once, and not for the copy that only lists the tools (codex-client.ts). */
  onSession(client: CodexClient): void;
  log(text: string): void;
}

export interface McpServer {
  /** Takes one message of Codex's. */
  take(message: unknown): void;
  /** Calls off all that runs: Codex has gone. */
  stop(): void;
}

// The version of MCP this was written to; Codex 0.178 to 0.180 ask for it.
const PROTOCOL = "2025-06-18";
const NOT_YOURS = "This is for Codex itself, not for you to call.";

const text = (answer: ToolAnswer) => ({ content: [{ type: "text", text: answer.text }], ...(answer.failed && { isError: true }) });
const said = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export function createMcpServer({ version, tools, resources, answerMaxBytes, send, onSession, log }: McpServerOptions): McpServer {
  const requests = createRequests(send);
  const running = new Map<RpcId, AbortController>();
  let client: CodexClient = { version: null, isSessions: false, showsForms: false };
  let isBegun = false;
  const begin = () => {
    if (isBegun) return;
    isBegun = true;
    onSession(client);
  };

  async function callTool(params: Record<string, unknown>, signal: AbortSignal): Promise<object> {
    const tool = tools.find((t) => t.name === params.name);
    if (!tool) throw new RpcFailure(INVALID_PARAMS, `Isoplan has no tool named ${String(params.name)}`);
    const meta = isObject(params._meta) ? params._meta : {};
    if (tool.isCodexsOwn && "callId" in meta) return text({ text: NOT_YOURS, failed: true });
    const thread = said(meta.threadId);
    const answer = await tool
      .run(isObject(params.arguments) ? params.arguments : {}, { thread, session: said(meta.sessionId) ?? thread, callId: said(meta.callId), signal, forms: createForms({ requests, canShow: () => client.showsForms, signal }) })
      .catch((err: unknown): ToolAnswer => {
        log(`${tool.name} failed: ${String((err as Error)?.stack ?? err)}`);
        return { text: `Isoplan couldn't do this: ${String((err as Error)?.message ?? err)}`, failed: true };
      });
    // Codex reads its own tools' answers whole.
    return text(tool.isCodexsOwn ? answer : { ...answer, text: cutAnswer(answer.text, answerMaxBytes) });
  }

  function readResource(params: Record<string, unknown>): object {
    const resource = resources.find((r) => r.uri === params.uri);
    if (!resource) throw new RpcFailure(INVALID_PARAMS, `Isoplan has nothing at ${String(params.uri)}`);
    return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: resource.read(isObject(params._meta) ? params._meta : {}) }] };
  }

  function answerTo({ method, params }: RpcRequest, signal: AbortSignal): object | Promise<object> {
    switch (method) {
      case "initialize":
        client = codexClient(params);
        return { protocolVersion: said(params.protocolVersion) ?? PROTOCOL, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "isoplan", title: "Isoplan", version } };
      case "ping":
        return {};
      case "tools/list":
        return { tools: tools.map(listed) };
      case "tools/call":
        return callTool(params, signal);
      case "resources/list":
        // The footer is named by its tool: here it would be offered to the model.
        return { resources: [] };
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "resources/read":
        return readResource(params);
      default:
        throw new RpcFailure(METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }

  async function answer(request: RpcRequest): Promise<void> {
    const stop = new AbortController();
    running.set(request.id, stop);
    try {
      const work = answerTo(request, stop.signal);
      const result = work instanceof Promise ? await work : work;
      if (!stop.signal.aborted) send({ id: request.id, result });
    } catch (err) {
      const failure = err instanceof RpcFailure ? err : new RpcFailure(INTERNAL_ERROR, "Isoplan couldn't answer this");
      if (failure !== err) log(`${request.method} failed: ${String((err as Error)?.stack ?? err)}`);
      if (!stop.signal.aborted) send({ id: request.id, error: { code: failure.code, message: failure.message } });
    } finally {
      if (running.get(request.id) === stop) running.delete(request.id);
    }
  }

  return {
    take(message) {
      const read = incoming(message);
      if (!read) return;
      if (read.kind === "request") {
        void answer(read);
        // Only a session's own is ever asked for either.
        if (read.method === "tools/call" || read.method === "resources/read") setImmediate(begin);
        return;
      }
      if (read.kind === "response") return requests.answer(read);
      if (read.method === "notifications/cancelled") return running.get(read.params.requestId as RpcId)?.abort();
      if (read.method === "notifications/initialized" && client.isSessions) begin();
    },
    stop() {
      for (const stop of running.values()) stop.abort();
    },
  };
}
