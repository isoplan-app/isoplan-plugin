// A stand-in office that takes github.com/team/app and Codex sessions, as the runner sees one: it greets
// the runner and each session as the office server does, and keeps all it is sent. It can end this
// computer's pairing, and pair it again from the link it then gives, as the office server does.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { WebSocketServer, type WebSocket } from "ws";

export type Message = { type: string; [field: string]: unknown };

export interface OfficeOptions {
  /** The coding agents it takes sessions of; without it, an office from before any but Claude Code. */
  sources?: string[] | undefined;
  /** What its welcome to a session says more: what else it takes part in. */
  welcome?: object;
  /** Answers a request of the runner's or a tool's; undefined leaves it to the office's own answers. */
  answer?(request: { method: string; path: string; body: string }): { status?: number; body: unknown } | undefined;
  /** What it answers a message of a session's or a tool's with, by the message's type; `session` is the one that sent it, and `say` the office's own. */
  replies?: Record<string, (message: Message, session: string | undefined, say: Office["say"]) => Message | undefined>;
}

/** The page of the link that pairs this computer, the first one and those after it. */
export const pairPage = (nth: number) => `https://acme.example/pair/k${nth}`;

export interface Office {
  /** The address the runner reports to. */
  url: string;
  /**
   * Ends this computer's pairing, as when an admin or its person revokes it, or they leave the office: whatever it
   * holds open is told and closed, and nothing of it is taken until it is paired again. A link that pairs it lasts `linkLastsMs`.
   */
  endPairing(o?: { linkLastsMs?: number }): void;
  /** The person opens the newest link that pairs this computer, and says yes. */
  openPairLink(): Promise<void>;
  /** How many links to pair this computer it has given. */
  pairLinks(): number;
  sent: Message[];
  /** Every agent the office heard of, with its newest facts, by its id. */
  agents(): Map<string, Record<string, unknown>>;
  /** Whether it was sent `text` anywhere. */
  heard(text: string): boolean;
  /** Says something to the newest session, or to `session` on the connection it has open all the time. */
  say(message: Message, session?: string): void;
  /** Says something to Isoplan's app, on the computer's own link: once that is there, if it isn't yet. */
  sayToApp(message: Message): void;
  /** Someone saved its repos on the floor. */
  reposSaved(): void;
  /** Tells the agent `agent` that someone else changed `file` too. */
  conflict(agent: string, file: string, text: string): void;
  close(): Promise<void>;
}

export async function startOffice({ sources = ["claude-code", "codex"], welcome, answer, replies }: OfficeOptions = {}): Promise<Office> {
  const sent: Message[] = [];
  const sessions = new Map<WebSocket, string>();
  const all = new Set<WebSocket>();
  let computer: WebSocket | null = null;
  const untold: Message[] = [];
  let hasEnded = false;
  let linkLasts = 600_000;
  const callbacks: string[] = [];
  const pairingEnded = { code: "pairing-ended", message: "This computer's pairing has ended: pair it again." };
  /** What it answers about the pairing, else undefined. */
  const aboutPairing = (asked: string, body: string): { status?: number; body: unknown } | undefined => {
    if (asked.endsWith("/pair")) {
      callbacks.push((JSON.parse(body) as { callback: string }).callback);
      return { body: { url: pairPage(callbacks.length), expires: new Date(Date.now() + linkLasts).toISOString() } };
    }
    if (asked.endsWith("/pair/token")) {
      hasEnded = false;
      return { body: { credential: "cred-2" } };
    }
    if (hasEnded) return { status: 401, body: { ...pairingEnded, error: pairingEnded.message } };
    return asked.endsWith("/token") ? { body: { token: "token-2", expires: new Date(Date.now() + 3_600_000).toISOString(), email: "sam@team.example" } } : undefined;
  };
  // What an office sends each computer once its repos were saved: Isoplan's app asks for its list then.
  const reposSaved = () => computer?.send(JSON.stringify({ type: "drive-policy", v, bypassAllowed: [] }));
  const refuse = (socket: WebSocket) => {
    socket.send(JSON.stringify({ type: "error", v, ...pairingEnded }));
    socket.close();
  };
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const piece of request) body += String(piece);
    const given = answer?.({ method: request.method!, path: request.url!, body }) ?? aboutPairing(request.url!, body) ?? { body: { version: "v1", repos: ["github.com/team/app"] } };
    response.writeHead(given.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(given.body));
    if (/\/repos\/(approve|remove)$/.test(request.url!)) reposSaved();
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    all.add(socket);
    socket.on("close", () => (all.delete(socket), sessions.delete(socket)));
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Message;
      if (hasEnded) return refuse(socket);
      sent.push(message);
      if (message.type === "runner") {
        computer = socket;
        socket.send(JSON.stringify({ type: "session-sharing", v, default: true, required: true, sources }));
        for (const waiting of untold.splice(0)) socket.send(JSON.stringify(waiting));
      }
      if (message.type === "hello") {
        sessions.set(socket, String(message.session));
        socket.send(JSON.stringify({ type: "welcome", v, projects: ["github.com/team/app"], fileKeys: true, ...welcome }));
      }
      const reply = replies?.[message.type]?.(message, sessions.get(socket), say);
      if (reply) socket.send(JSON.stringify({ v, ...reply }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const say = (message: Message, session?: string) => {
    // A tool of a session's asks on a link of its own, after the session's.
    const links = [...sessions];
    const link = session === undefined ? links.at(-1) : links.find(([, id]) => id === session);
    link?.[0].send(JSON.stringify({ v, ...message }));
  };
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`,
    sent,
    endPairing({ linkLastsMs = linkLasts } = {}) {
      hasEnded = true;
      linkLasts = linkLastsMs;
      for (const socket of all) refuse(socket);
    },
    async openPairLink() {
      const { status } = await fetch(`${callbacks.at(-1)}?code=c1`);
      if (status !== 200) throw new Error(`the link answered ${status}`);
    },
    pairLinks: () => callbacks.length,
    agents() {
      const agents = new Map<string, Record<string, unknown>>();
      for (const message of sent)
        for (const facts of [message.facts, message.upsert] as ({ agents?: { id: string }[] } | undefined)[]) for (const agent of facts?.agents ?? []) agents.set(agent.id, { ...agents.get(agent.id), ...agent });
      return agents;
    },
    heard: (text) => JSON.stringify(sent).includes(text),
    say,
    sayToApp: (message) => void (computer ? computer.send(JSON.stringify(message)) : untold.push(message)),
    reposSaved,
    conflict: (agent, file, text) => say({ type: "conflict", agent, file, text }),
    close: () => new Promise((resolve) => (sockets.close(), server.closeAllConnections(), server.close(() => resolve()))),
  };
}
