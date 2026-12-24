// What the tests of a reported hook-fed session share: a stand-in office server, and a repo it takes
// on a computer of its own, both real.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { WebSocketServer } from "ws";
import { tempRoot } from "./fixture.js";

export type Message = { type: string; [key: string]: unknown };

/** A stand-in office that takes github.com/team/app: every socket opened to it and all it was sent. */
export async function standInOffice() {
  const connections: Message[][] = [];
  const server = http.createServer((_request, response) => void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "v1", repos: ["github.com/team/app"] })));
  const wss = new WebSocketServer({ server });
  let drop = () => {};
  let say = (_message: Message) => {};
  wss.on("connection", (ws) => {
    const messages: Message[] = [];
    connections.push(messages);
    drop = () => ws.terminate();
    say = (message) => ws.send(JSON.stringify(message));
    ws.on("message", (data) => {
      const message = JSON.parse(String(data)) as Message;
      messages.push(message);
      if (message.type === "hello") ws.send(JSON.stringify({ type: "welcome", v: 1, projects: ["github.com/team/app"], fileKeys: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`,
    connections,
    /** Drops its newest socket. */
    drop: () => drop(),
    /** Sends down its newest socket. */
    say: (message: Message) => say(message),
    close: () => new Promise((resolve) => (wss.close(), server.closeAllConnections(), server.close(resolve))),
  };
}

/** A computer whose person reports to the office at `url`, with a checkout of the office's repo on the branch voucher-fix. */
export function computerWithRepo(url: string) {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const repo = path.join(root, "app");
  fs.mkdirSync(path.join(claudeDir, "isoplan"), { recursive: true });
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Repo Name", "-c", "user.email=a@example.com", ...args], { cwd: repo, windowsHide: true });
  git("init", "-q", "-b", "voucher-fix");
  git("remote", "add", "origin", "https://github.com/team/app.git");
  git("commit", "-q", "--allow-empty", "-m", "first");
  git("config", "user.name", "Repo Name");
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-1", displayName: "Sam" } }));
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ server: url }));
  return { claudeDir, repo };
}
