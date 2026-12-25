// A stand-in office server for the handover commands' tests, and a computer connected to it: a
// throwaway Claude config folder that names the office and holds its list of repos.

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PROTOCOL_VERSION } from "@isoplan/protocol";
import { WebSocketServer } from "ws";
import { approvedPath } from "../data-layer/approved-file.js";

type Message = { type: string } & Record<string, unknown>;

export interface StandInOffice {
  server: string;
  /** Every plain request: its path after /data-layer, and what it held. */
  asked: { at: string; body: Record<string, unknown> }[];
  /** Every message on its links, the hellos too, in order. */
  heard: Message[];
  close(): Promise<void>;
}

/**
 * `room` is what it answers a code's look-up with, null for a code it doesn't know. `answers` is
 * what it says to each message by its type, nothing for the rest. `refuses` is the code it refuses a hello with.
 * `repos` is its list of repos, for whoever asks it again.
 */
export async function standInOffice({ room = () => null, answers = {}, refuses, repos }: { room?: (code: string) => object | null; answers?: Record<string, (message: Message) => Message>; refuses?: string; repos?: string[] } = {}): Promise<StandInOffice> {
  const asked: StandInOffice["asked"] = [];
  const heard: Message[] = [];
  const plain = http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      const body = JSON.parse(text || "{}") as Record<string, unknown>;
      asked.push({ at: request.url!.replace("/data-layer", ""), body });
      const found = repos && request.url!.endsWith("/repos") ? { version: "v2", repos } : room(String(body.code));
      response.statusCode = found ? 200 : 404;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(found ?? { error: "that take code is wrong" }));
    });
  });
  const links = new WebSocketServer({ server: plain });
  links.on("connection", (link) =>
    link.on("message", (data) => {
      const message = JSON.parse(String(data)) as Message;
      heard.push(message);
      const answer = message.type === "hello" ? refuses && { type: "error", code: refuses, message: refuses } : answers[message.type]?.(message);
      if (answer) link.send(JSON.stringify({ v: PROTOCOL_VERSION, ...answer }));
    }),
  );
  await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
  return {
    server: `ws://127.0.0.1:${(plain.address() as AddressInfo).port}/data-layer`,
    asked,
    heard,
    close: () => {
      for (const link of links.clients) link.terminate();
      plain.closeAllConnections();
      return new Promise((resolve) => plain.close(() => resolve()));
    },
  };
}

/** The environment of a computer connected to `offices`, each with the repos its list holds; `old` lists were last read an hour ago. */
export function connectedComputer(root: string, offices: { label: string; server: string; repos: string[]; old?: true }[]): NodeJS.ProcessEnv {
  const claudeDir = path.join(root, "claude");
  fs.mkdirSync(path.join(claudeDir, "isoplan"), { recursive: true });
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ servers: offices.map(({ label, server }) => ({ label, server })) }));
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "4f9c", displayName: "Ada" } }));
  for (const { server, repos, old } of offices) {
    const checked = Date.now() - (old ? 3600000 : 0);
    fs.mkdirSync(path.dirname(approvedPath(claudeDir, server)), { recursive: true });
    fs.writeFileSync(approvedPath(claudeDir, server), JSON.stringify({ server, version: "v1", repos, fetched: checked, checked }));
  }
  return { ...process.env, CLAUDE_CONFIG_DIR: claudeDir };
}
