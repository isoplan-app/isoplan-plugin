// The runner's worker (dist/runner.js --worker, rebuilt with every change) hears which coding agents'
// sessions its office takes on each connection, and an office put back to an earlier version is heard
// as one (isoplan-app#489).

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { afterEach, expect, test } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { modDir, tempRoot } from "../data-layer/fixture.js";

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

test("runner worker: an office that lists codex is heard as taking Codex sessions, and as Claude Code's alone once it comes back from before them", { timeout: 60000 }, async () => {
  let sources: string[] | undefined = ["claude-code", "codex"];
  let link: WebSocket | null = null;
  const server = http.createServer((_request, response) => void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "v1", repos: ["github.com/team/app"] })));
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) =>
    ws.on("message", (data) => {
      if ((JSON.parse(String(data)) as { type: string }).type !== "runner") return;
      link = ws;
      // As the office server greets a runner: its session-sharing, then the rest.
      ws.send(JSON.stringify({ type: "session-sharing", v, default: true, required: true, ...(sources && { sources }) }));
      ws.send(JSON.stringify({ type: "handovers", v, waiting: [], given: [], took: [] }));
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (wss.close(), server.closeAllConnections(), server.close(resolve))));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`;

  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const isoplanDir = path.join(claudeDir, "isoplan");
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  fs.mkdirSync(isoplanDir, { recursive: true });
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-1", displayName: "Sam" } }));
  fs.writeFileSync(path.join(isoplanDir, "config.json"), JSON.stringify({ servers: [{ label: "office", server: url }] }));
  fs.writeFileSync(path.join(isoplanDir, "pairing.json"), JSON.stringify({ accounts: {}, offices: { [url]: { "claude:acc-1": { server: url, credential: "cred", token: "token", tokenExpires: Date.now() + 86400000 } } } }));
  const worker = spawn(process.execPath, [path.join(modDir, "dist", "runner.js"), "--claude-dir", claudeDir, "--worker"], {
    cwd: claudeDir,
    env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ISOPLAN_NO_OS_REGISTRATION: "1" },
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
  closing.push(async () => {
    if (worker.exitCode !== null) return;
    const exited = new Promise((resolve) => worker.on("exit", resolve));
    worker.stdin.end();
    const stopped = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))]);
    if (stopped || !worker.pid) return;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(worker.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else worker.kill("SIGKILL");
  });

  const heard = () => {
    const log = path.join(isoplanDir, "logs", "runner.log");
    return fs.existsSync(log) ? [...fs.readFileSync(log, "utf8").matchAll(/takes sessions of (.*)/g)].map((m) => m[1]!.trim()) : [];
  };
  await expect.poll(heard, { timeout: 30000 }).toEqual(["claude-code, codex"]);
  sources = undefined;
  link!.terminate();
  await expect.poll(heard, { timeout: 15000 }).toEqual(["claude-code, codex", "claude-code"]);
});
