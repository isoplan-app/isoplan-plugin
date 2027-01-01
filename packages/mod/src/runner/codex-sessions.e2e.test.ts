// The runner's worker (dist/runner.js --worker, rebuilt with every change) with a Codex session on its
// pipe and two offices that both take its repo, one of them from before Codex (isoplan-app#489): what
// each is sent, a note back to the idle agent through Codex's own `queue`, a stand-in here, and the
// same session after the worker has started again.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { afterEach, expect, test } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { modDir } from "../data-layer/fixture.js";
import { computerWithRepo, type Message } from "../data-layer/hook-fed-fixture.js";
import { openPipe, pipeInfoPath, readPipeInfo, writeLine, type AboutAgentSession, type PipeInfo } from "../pipe/pipe.js";
import { writeCodexRecord } from "./codex-record.js";

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

/** An office that greets a runner as the office server does; without `sources`, one from before agents other than Claude Code. */
async function office(sources?: string[]) {
  const sent: Message[] = [];
  const sessions = new Set<WebSocket>();
  const server = http.createServer((_request, response) => void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "v1", repos: ["github.com/team/app"] })));
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) =>
    ws.on("message", (data) => {
      const message = JSON.parse(String(data)) as Message;
      sent.push(message);
      if (message.type === "runner") ws.send(JSON.stringify({ type: "session-sharing", v, default: true, required: true, ...(sources && { sources }) }));
      if (message.type === "hello") {
        sessions.add(ws);
        ws.send(JSON.stringify({ type: "welcome", v, projects: ["github.com/team/app"], fileKeys: true }));
      }
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (wss.close(), server.closeAllConnections(), server.close(resolve))));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`, sent, say: (message: Message) => [...sessions].at(-1)!.send(JSON.stringify(message)) };
}

async function worker(claudeDir: string, home: string) {
  const before = fs.existsSync(pipeInfoPath(claudeDir)) ? fs.readFileSync(pipeInfoPath(claudeDir), "utf8") : "";
  const child = spawn(process.execPath, [path.join(modDir, "dist", "runner.js"), "--claude-dir", claudeDir, "--worker"], {
    cwd: claudeDir,
    env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ISOPLAN_NO_OS_REGISTRATION: "1" },
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.on("exit", resolve));
    child.stdin.end();
    const stopped = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))]);
    if (stopped || !child.pid) return;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else child.kill("SIGKILL");
  };
  closing.push(stop);
  let info: PipeInfo | null = null;
  await expect
    .poll(async () => fs.existsSync(pipeInfoPath(claudeDir)) && fs.readFileSync(pipeInfoPath(claudeDir), "utf8") !== before && !!(info = await readPipeInfo(claudeDir)), { timeout: 30000 })
    .toBe(true);
  const say = async (message: object): Promise<Record<string, unknown>[]> => {
    const got: Record<string, unknown>[] = [];
    const socket = (await openPipe(info!, (line) => void got.push(line as Record<string, unknown>)))!;
    const closed = new Promise((resolve) => socket.on("close", resolve));
    writeLine(socket, { v: 1, token: info!.token, ...message });
    await closed;
    return got;
  };
  return {
    stop,
    say,
    hello: async (cwd: string) => writeLine((await openPipe(info!, () => {}))!, { v: 1, token: info!.token, type: "hello", session: "s1", source: "codex", cwd, since: 1, messages: false, root: "/plugin", version: "1.0.0" }),
    event: async (event: AgentEvent) => (await say({ type: "agent-event", ...event }))[0]!,
  };
}

test("runner worker: a Codex session goes to the office that takes them, and nothing of it to one that doesn't; a note starts its idle agent; a new worker carries on where the last was", { timeout: 120000 }, async () => {
  const takes = await office(["claude-code", "codex"]);
  const before = await office();
  const { claudeDir, repo } = computerWithRepo(takes.url);
  const isoplanDir = path.join(claudeDir, "isoplan");
  const home = path.join(claudeDir, "..", "home");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(isoplanDir, "config.json"), JSON.stringify({ servers: [{ label: "takes", server: takes.url }, { label: "before", server: before.url }] }));
  const credential = { credential: "cred", token: "token", tokenExpires: Date.now() + 86400000 };
  fs.writeFileSync(path.join(isoplanDir, "pairing.json"), JSON.stringify({ accounts: {}, offices: Object.fromEntries([takes, before].map((o) => [o.url, { "claude:acc-1": { server: o.url, ...credential } }])) }));
  // Codex's own command, which writes down what it was asked.
  const script = path.join(home, "codex.js");
  const ran = path.join(home, "ran.txt");
  fs.writeFileSync(script, `require("fs").appendFileSync(${JSON.stringify(ran)}, JSON.stringify(process.argv.slice(2)) + "\\n");`);
  await writeCodexRecord(claudeDir, { command: [process.execPath, script], home: path.join(home, ".codex") });

  const w = await worker(claudeDir, home);
  const s = by("s1", repo, { start: Date.now() - 6000 });
  await w.hello(repo);
  await expect.poll(() => w.event(s.start()), { timeout: 10000 }).toEqual({ type: "agent-answer" });
  for (const e of [s.prompt("the person's own words"), s.model({ input: 500, output: 20 }), s.patch("cart.ts"), s.stop()]) expect(await w.event(e)).toEqual({ type: "agent-answer" });
  const usage = () => takes.sent.flatMap((m) => [m.facts, m.upsert] as { agents?: { usage?: { input: number } }[] }[]).flatMap((f) => f?.agents ?? []).flatMap((a) => a.usage?.input ?? []);
  await expect.poll(usage, { timeout: 30000 }).toContain(500);
  await expect.poll(() => JSON.stringify(takes.sent), { timeout: 10000 }).toContain('"name":"cart.ts"');
  // What Isoplan's tools in the session go by to hand it over, and which office they may talk to.
  const about = async () => ((await w.say({ type: "agent-session", source: "codex", session: "s1" })) as unknown as [{ about: AboutAgentSession }])[0].about;
  await expect.poll(async () => (await about()).officesTake, { timeout: 10000 }).toEqual({ [takes.url]: true, [before.url]: false });
  const { folder, editedFiles, hasTurns } = await about();
  expect([path.relative(repo, folder!), editedFiles.map((f) => path.relative(repo, f)), hasTurns]).toEqual(["", ["cart.ts"], true]);

  takes.say({ type: "conflict", v, agent: "codex:s1:lead", file: "cart.ts", text: "Possible conflict: cart.ts was also edited 1m ago by Kim" });
  const line = "Isoplan: check whether your change to cart.ts conflicts with someone else's.";
  // Its footer goes on being read while it is on a screen.
  const footer = () => w.say({ type: "agent-footer", source: "codex", session: "s1", name: "the person's own words", contextWindow: 258400, used: true, at: Date.now() });
  await expect.poll(async () => (await footer(), fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").trim().split("\n").map((l) => JSON.parse(l) as unknown) : []), { timeout: 15000 }).toEqual([["queue", "--thread", "s1", "--message", line]]);
  await w.stop();

  const again = await worker(claudeDir, home);
  await again.hello(repo);
  await expect.poll(async () => (await again.event(s.prompt(line))).context, { timeout: 10000 }).toMatch(/^Possible conflict: cart\.ts/);
  expect(await again.event(s.model({ input: 200, output: 10 }))).toEqual({ type: "agent-answer" });
  await expect.poll(() => Math.max(...usage()), { timeout: 30000 }).toBe(700);
  // Never lower at any point, so the office's count of the session never goes back.
  expect(usage()).toEqual([...usage()].sort((a, b) => a - b));

  // The office from before heard of the runner alone.
  expect(before.sent.length).toBeGreaterThan(0);
  expect(before.sent.filter((m) => m.type === "hello")).toEqual([]);
  expect(JSON.stringify(before.sent)).not.toMatch(/codex:|"codex"|cart\.ts|voucher-fix/);
  expect(JSON.stringify(takes.sent)).not.toContain("own words");
});
