// A stand-in office that takes github.com/team/app and Codex sessions, as the runner sees one: it greets
// the runner and each session as the office server does, and keeps all it is sent.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { WebSocketServer, type WebSocket } from "ws";

export type Message = { type: string; [field: string]: unknown };

export interface OfficeOptions {
  /** The coding agents it takes sessions of; without it, an office from before any but Claude Code. */
  sources?: string[] | undefined;
  /** Answers a request of the runner's or a tool's; undefined leaves it to the office's own answers. */
  answer?(request: { method: string; path: string; body: string }): { status?: number; body: unknown } | undefined;
  /** What it answers a message of a session's or a tool's with, by the message's type. */
  replies?: Record<string, (message: Message) => Promise<Message | undefined>>;
}

export interface Office {
  /** The address the runner reports to. */
  url: string;
  sent: Message[];
  /** Every agent the office heard of, with its newest facts, by its id. */
  agents(): Map<string, Record<string, unknown>>;
  /** Whether it was sent `text` anywhere. */
  heard(text: string): boolean;
  /** Says something to the newest session. */
  say(message: Message): void;
  /** Says something to Isoplan's app, on the computer's own link: once that is there, if it isn't yet. */
  sayToApp(message: Message): void;
  /** Tells the agent `agent` that someone else changed `file` too. */
  conflict(agent: string, file: string, text: string): void;
  close(): Promise<void>;
}

export async function startOffice({ sources = ["claude-code", "codex"], answer, replies }: OfficeOptions = {}): Promise<Office> {
  const sent: Message[] = [];
  const sessions = new Set<WebSocket>();
  let computer: WebSocket | null = null;
  const untold: Message[] = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const piece of request) body += String(piece);
    const given = answer?.({ method: request.method!, path: request.url!, body }) ?? { body: { version: "v1", repos: ["github.com/team/app"] } };
    response.writeHead(given.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(given.body));
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    socket.on("close", () => sessions.delete(socket));
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Message;
      sent.push(message);
      if (message.type === "runner") {
        computer = socket;
        socket.send(JSON.stringify({ type: "session-sharing", v, default: true, required: true, sources }));
        for (const waiting of untold.splice(0)) socket.send(JSON.stringify(waiting));
      }
      if (message.type === "hello") {
        sessions.add(socket);
        socket.send(JSON.stringify({ type: "welcome", v, projects: ["github.com/team/app"], fileKeys: true }));
      }
      void replies?.[message.type]?.(message).then((reply) => reply && socket.send(JSON.stringify({ v, ...reply })));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const say = (message: Message) => [...sessions].at(-1)?.send(JSON.stringify(message));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`,
    sent,
    agents() {
      const agents = new Map<string, Record<string, unknown>>();
      for (const message of sent)
        for (const facts of [message.facts, message.upsert] as ({ agents?: { id: string }[] } | undefined)[]) for (const agent of facts?.agents ?? []) agents.set(agent.id, { ...agents.get(agent.id), ...agent });
      return agents;
    },
    heard: (text) => JSON.stringify(sent).includes(text),
    say,
    sayToApp: (message) => void (computer ? computer.send(JSON.stringify(message)) : untold.push(message)),
    conflict: (agent, file, text) => say({ type: "conflict", v, agent, file, text }),
    close: () => new Promise((resolve) => (sockets.close(), server.closeAllConnections(), server.close(() => resolve()))),
  };
}
