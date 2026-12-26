// A colleague's session in a multiplayer session (isoplan-app#530), end to end on the colleague's
// computer: a runner's worker (dist/runner.js --worker, rebuilt with every change), started hidden as
// the supervisor starts it, in a Claude folder of its own that has Isoplan's plugin installed, with
// real Claude Code against a stand-in Messages API (ANTHROPIC_BASE_URL, a dummy key), linked to a
// stand-in office that takes the project. The office's start opens the session under the id it gave,
// without the tools that edit files, with Isoplan's hooks module connected to the runner; its first
// request names the brief, which is on disk. Then the runner stops with the session in a live
// multiplayer session and starts again: Claude Code connects the hooks module as it resumes, before any
// input, so the session is back with nothing asked of the model. A copy Sam then makes of the session
// with Claude Code's own --fork-session is one too: told it is there to read, and under the same title. Nothing here opens a window, signs in
// or registers anything with the operating system (ISOPLAN_NO_OS_REGISTRATION).

import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DriveMessageSchema, OfficeServerMessageSchema, PROTOCOL_VERSION } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { git, remoteAndClone } from "../handoff/fixture.js";
import type { DataLayerLine } from "../lines.js";
import { relay } from "../pipe/client.js";
import { findClaude } from "../runner/claude-binary.js";
import { registryPath } from "../runner/registry.js";
import { colleagueSessionsPath } from "./colleague-sessions.js";

vi.setConfig({ testTimeout: 240000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function until(check: () => boolean, what: string, said: () => string, ms = 90000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${said()}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const PROJECT = "git.example.com/team/shop";
const REMOTE = "git@git.example.com:team/shop.git";
const SAM = { id: "claude:acc-sam", name: "Sam" };
const COLLEAGUES = "0b5c4d3e-0000-4000-8000-000000000530";
const ANOTHER = "0b5c4d3e-0000-4000-8000-000000000531";
const COPY = "0b5c4d3e-0000-4000-8000-000000000532";

// A stand-in ssh: git's request for the repo is served from the bare repo FAKE_REMOTE names.
const FAKE_SSH = `
import { spawn } from "node:child_process";
spawn("git", ["upload-pack", process.env.FAKE_REMOTE], { stdio: "inherit", windowsHide: true }).on("exit", (code) => process.exit(code ?? 1));
`;

type Asked = { model: string; tools: string[]; said: string };

/** A stand-in Messages API that answers "ok", with what each request that has tools was for: the session's own turns. */
async function messagesApi() {
  const asked: Asked[] = [];
  let n = 0;
  const server = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8").on("data", (piece: string) => (body += piece));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages")) return void response.writeHead(404).end();
      if (request.url.includes("count_tokens")) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      const b = JSON.parse(body) as { model: string; stream?: boolean; tools?: { name: string }[]; messages: { role: string; content: unknown }[] };
      if (b.tools?.length) asked.push({ model: b.model, tools: b.tools.map((t) => t.name), said: JSON.stringify(b.messages.filter((m) => m.role === "user").map((m) => m.content)) });
      const usage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const message = { id: `msg_${++n}`, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage };
      if (!b.stream) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const event = (type: string, data: Record<string, unknown>) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event("message_start", { message });
      event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "ok" } });
      event("content_block_stop", { index: 0 });
      event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
      event("message_stop", {});
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

type Message = { type: string; [field: string]: unknown };

/** A stand-in office that takes PROJECT and drives sessions: each runner's connection gets a drive-policy, and every message is kept by connection. */
async function office() {
  let live = true;
  const connections: { ws: WebSocket; messages: Message[]; open: boolean }[] = [];
  const server = http.createServer((request, response) => {
    if (!request.url?.startsWith("/data-layer/repos")) return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "v1", repos: [PROJECT] }));
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) => {
    const c = { ws, messages: [] as Message[], open: true };
    connections.push(c);
    ws.on("close", () => (c.open = false));
    ws.on("message", (data) => {
      const m = JSON.parse(String(data)) as Message;
      c.messages.push(m);
      if (m.type === "runner") ws.send(JSON.stringify({ type: "drive-policy", v: PROTOCOL_VERSION, bypassAllowed: [] }));
      // As the office says to a session with its facts: here, that it is a colleague's in a live multiplayer session.
      if (m.type === "full" && live && c.messages[0]!.session === `claude-code:${COLLEAGUES}`) ws.send(JSON.stringify(OfficeServerMessageSchema.parse({ type: "multiplayer-state", v: PROTOCOL_VERSION, sessions: [{ id: "mp-1", role: "colleague", other: "Adam", state: "live", liveSeconds: 5, listening: true }] })));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (wss.close(), server.closeAllConnections(), server.close(resolve))));
  const runner = () => connections.filter((c) => c.open && c.messages[0]?.type === "runner").at(-1);
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`,
    runner,
    /** The multiplayer session is over, as each session's link is told from now on. */
    end() {
      live = false;
      for (const c of connections) if (c.open && c.messages[0]?.session === `claude-code:${COLLEAGUES}`) c.ws.send(JSON.stringify({ type: "multiplayer-state", v: PROTOCOL_VERSION, sessions: [] }));
    },
    driven: (kind: string) => (runner()?.messages ?? []).filter((m) => m.type === "driven" && m.kind === kind),
    drive: (m: Record<string, unknown>) => runner()!.ws.send(JSON.stringify(DriveMessageSchema.parse({ type: "drive", v: PROTOCOL_VERSION, by: SAM, ...m }))),
    /** The session facts of each of the session's own links that is open now, as it last sent them. */
    session: (id: string) =>
      connections
        .filter((c) => c.open && c.messages.some((m) => m.type === "hello" && m.session === `claude-code:${id}`))
        .flatMap((c) => c.messages.filter((m) => m.type === "full").slice(-1))
        .map((m) => (m.facts as { session: { title?: string; hooks?: boolean } }).session),
    /** Each title the session's facts ever gave the office. */
    titles: (id: string) => [...new Set(connections.filter((c) => c.messages[0]?.session === `claude-code:${id}`).flatMap((c) => c.messages.filter((m) => m.type === "full").map((m) => (m.facts as { session: { title?: string } }).session.title)))],
    everything: () => JSON.stringify(connections.map((c) => c.messages.map((m) => (m.type === "driven" ? `driven ${String(m.kind)} ${String(m.detail ?? m.text ?? "")}` : m.type)))),
  };
}

test("on the colleague's computer: the session opens under the office's id without the tools that edit files and with Isoplan's hooks module, briefed; and a runner that starts again has it back, its hooks module connected, before anything is asked of it", async () => {
  const claudeBinary = await findClaude(process.env, process.platform, os.homedir());
  if (!claudeBinary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const root = tempRoot();
  const home = path.join(root, "home");
  const claudeDir = path.join(root, "claude");
  const isoplanDir = path.join(claudeDir, "isoplan");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(isoplanDir, "runner"), { recursive: true });
  const o = await office();
  const api = await messagesApi();

  // Sam's checkout, one commit behind the branch Adam pushed. Its origin is the project's, reached through the stand-in ssh.
  const { clone, remote } = remoteAndClone(root);
  const adams = remoteAndClone(root, "adams").clone;
  git(adams, "switch", "-q", "-c", "feat/refund");
  fs.writeFileSync(path.join(adams, "refund.js"), "refund();\n");
  git(adams, "add", ".");
  git(adams, "commit", "-q", "-m", "refund");
  git(adams, "push", "-q", "origin", "feat/refund");
  git(clone, "remote", "set-url", "origin", REMOTE);
  const ssh = path.join(root, "fake-ssh.mjs");
  fs.writeFileSync(ssh, FAKE_SSH);
  const forward = (p: string) => p.replace(/\\/g, "/");

  const json = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value));
  json(path.join(claudeDir, ".claude.json"), { oauthAccount: { accountUuid: SAM.id.slice("claude:".length), displayName: SAM.name } });
  json(path.join(isoplanDir, "config.json"), { servers: [{ label: "Office", server: o.url }] });
  json(path.join(isoplanDir, "runner.json"), { desktopApp: false, startAtLogin: false });
  json(path.join(isoplanDir, "pairing.json"), { accounts: {}, offices: { [o.url]: { [SAM.id]: { server: o.url, credential: "cred", token: "token", tokenExpires: Date.now() + 86400000 } } } });
  json(path.join(isoplanDir, "claude-binary.json"), { path: claudeBinary });
  // The runner here is a worker with no supervisor, so the plugin is told one is holding off, and starts none beside it.
  json(path.join(isoplanDir, "runner", "lock.json"), { pid: 0, until: Date.now() + 3600000, reason: "not-wanted" });
  // A session of Sam's in the checkout, so the runner lists it as a folder to start in.
  const earlier = path.join(claudeDir, "projects", clone.replace(/[^a-zA-Z0-9]/g, "-"), "s1.jsonl");
  fs.mkdirSync(path.dirname(earlier), { recursive: true });
  fs.writeFileSync(earlier, JSON.stringify({ type: "user", cwd: clone, sessionId: "s1", timestamp: new Date().toISOString(), message: { role: "user", content: "hi" } }) + "\n");

  // This session's own Claude Code, Anthropic and Isoplan variables never reach any of it.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_|ISOPLAN_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, GIT_SSH_COMMAND: `"${forward(process.execPath)}" "${forward(ssh)}"`, GIT_SSH_VARIANT: "simple", FAKE_REMOTE: remote, ISOPLAN_NO_OS_REGISTRATION: "1", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };

  // The plugin, installed as a person installs it, from a marketplace of its own that holds what it runs from.
  const market = path.join(root, "market");
  fs.mkdirSync(path.join(market, ".claude-plugin"), { recursive: true });
  json(path.join(market, ".claude-plugin", "marketplace.json"), { name: "isoplan", owner: { name: "Isoplan" }, plugins: [{ name: "isoplan", source: "./isoplan" }] });
  for (const each of [".claude-plugin", "hooks", "commands", "prompts", "dist", "config.json", "runner.json", "secret-patterns.json", "personal-data-patterns.json"]) fs.cpSync(path.join(modDir, each), path.join(market, "isoplan", each), { recursive: true });
  for (const args of [["plugin", "marketplace", "add", market], ["plugin", "install", "isoplan@isoplan"]]) execFileSync(claudeBinary, args, { env, cwd: root, windowsHide: true, stdio: "pipe" });

  const startWorker = () => {
    const child: ChildProcess = spawn(process.execPath, [path.join(modDir, "dist", "runner.js"), "--claude-dir", claudeDir, "--worker"], { cwd: claudeDir, env, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    const exited = new Promise((resolve) => child.on("exit", resolve));
    const stop = async () => {
      if (child.exitCode !== null) return;
      child.stdin!.end();
      const stopped = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))]);
      if (stopped || !child.pid) return;
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else child.kill("SIGKILL");
    };
    closing.push(stop);
    return stop;
  };
  const logs = path.join(isoplanDir, "logs");
  const said = () => [`the office: ${o.everything()}`, ...(fs.existsSync(logs) ? fs.readdirSync(logs).map((f) => `${f}: ${fs.readFileSync(path.join(logs, f), "utf8")}`) : [])].join("\n");
  const waitFor = (check: () => boolean, what: string) => until(check, what, said);

  const stop = startWorker();
  type Folders = { repos: { project: string; folders: string[]; branches?: string[] }[] };
  const listed = () => (o.driven("folders").at(-1) as Folders | undefined)?.repos.find((r) => r.project === PROJECT);
  await waitFor(() => !!listed(), "the runner lists Sam's checkout");
  expect(o.runner()!.messages[0]).toMatchObject({ type: "runner", drive: true, multiplayer: true });

  o.drive({
    id: "d1",
    kind: "start",
    project: { id: PROJECT, name: "shop" },
    folder: listed()!.folders[0],
    permissions: "auto",
    multiplayer: { id: "mp-1", session: COLLEAGUES, owner: "Adam", ownerSession: "claude-code:adams", colleague: "Sam", title: "Refund button", summary: "Adam is adding a refund button.", brief: "It calls refund().", briefAt: new Date().toISOString(), ownerBranch: "feat/refund" },
  });
  await waitFor(() => o.driven("turn-ended").length === 1, "the session's first turn");
  expect(o.driven("started")[0]).toMatchObject({ id: "d1", session: `claude-code:${COLLEAGUES}` });
  const turn = api.asked.find((r) => r.said.includes("Adam wants your view: Refund button."))!;
  expect(turn).toBeDefined();
  // The model is told of no tool that edits files, and still has those it reads and runs with.
  for (const tool of ["Edit", "Write", "NotebookEdit"]) expect(turn.tools).not.toContain(tool);
  expect(turn.tools).toEqual(expect.arrayContaining(["Read", "Bash"]));
  const brief = fs.readFileSync(path.join(isoplanDir, "starts", COLLEAGUES, "brief.md"), "utf8");
  expect(turn.said).toContain("brief.md");
  expect(brief).toContain("> It calls refund().");
  expect(brief).toContain("This folder is 1 commit behind it");
  expect(JSON.parse(fs.readFileSync(colleagueSessionsPath(claudeDir), "utf8")).sessions).toEqual([expect.objectContaining({ session: COLLEAGUES, server: o.url, owner: "Adam" })]);
  // Reported by the runner for Isoplan's hooks module in it, under its own title.
  await waitFor(() => o.session(COLLEAGUES)[0]?.hooks === true, "the session's hooks module connected");
  expect(o.session(COLLEAGUES)).toEqual([expect.objectContaining({ title: "Multiplayer with Adam", hooks: true })]);

  // The runner knows from the office that its multiplayer session is live, and stops.
  const isLive = () => (JSON.parse(fs.readFileSync(registryPath(claudeDir), "utf8")) as { processes: { session: string; driven?: { multiplayerLive?: true } }[] }).processes.some((r) => r.session === `claude-code:${COLLEAGUES}` && r.driven?.multiplayerLive === true);
  await waitFor(isLive, "the session known to be in a live multiplayer session");
  await stop();
  expect(isLive()).toBe(true);
  const turns = api.asked.length;
  // A second session opened here for a multiplayer session, whose hooks module this test is.
  const known = JSON.parse(fs.readFileSync(colleagueSessionsPath(claudeDir), "utf8")) as { sessions: object[] };
  json(colleagueSessionsPath(claudeDir), { ...known, sessions: [...known.sessions, { session: ANOTHER, server: o.url, owner: "Valentina", at: new Date().toISOString() }] });

  await until(() => o.runner() === undefined && o.session(COLLEAGUES).length === 0, "the runner gone", said);
  startWorker();
  await waitFor(() => o.driven("held").length === 1, "the session held again");
  expect(o.driven("held")[0]).toMatchObject({ session: `claude-code:${COLLEAGUES}`, why: "restored" });
  await waitFor(() => o.session(COLLEAGUES)[0]?.hooks === true, "its hooks module connected again, with no instruction sent");
  expect(o.driven("turn-started")).toEqual([]);
  expect(api.asked.length).toBe(turns);

  // Once the office says it is over, a runner that starts again leaves the session closed.
  await waitFor(isLive, "it is still live");
  o.end();
  await waitFor(() => !isLive(), "it is over");

  // Whatever hooks module registers for a session recorded here is told what it is before anything of an office's.
  const lines: DataLayerLine[] = [];
  let on = true;
  closing.push(async () => void (on = false));
  void relay({ claudeDir, hello: { session: ANOTHER, cwd: clone, since: Date.now(), messages: true, root: modDir, version: "0.28.2" }, out: (line) => void lines.push(line), goOn: () => on, startRunner: async () => "running", retryMs: async () => 200 });
  await waitFor(() => lines.some((l) => l.type === "multiplayer-colleague-session"), "the hooks module told");
  expect(lines.filter((l) => l.type !== "runner").slice(0, 2)).toEqual([expect.objectContaining({ type: "settings-key" }), { type: "multiplayer-colleague-session", owner: "Valentina" }]);

  // Sam goes on in a copy, which real Claude Code writes under an id of its own.
  const copying = spawn(claudeBinary, ["-p", "--resume", COLLEAGUES, "--fork-session", "--session-id", COPY, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], { cwd: clone, env, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  closing.push(async () => {
    if (copying.exitCode !== null) return;
    const gone = new Promise((resolve) => copying.on("exit", resolve));
    copying.stdin.end();
    if (!(await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))]))) copying.kill();
  });
  copying.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: "go on in a copy" } }) + "\n");
  await waitFor(() => o.session(COPY).length > 0, "the copy reported");
  expect(o.session(COPY)).toEqual([expect.objectContaining({ title: "Multiplayer with Adam", copiedFrom: [`claude-code:${COLLEAGUES}`] })]);
  // Every connection it ever had said so from the first facts on.
  expect(o.titles(COPY)).toEqual(["Multiplayer with Adam"]);
  expect((JSON.parse(fs.readFileSync(colleagueSessionsPath(claudeDir), "utf8")) as { sessions: object[] }).sessions).toContainEqual(expect.objectContaining({ session: COPY, server: o.url, owner: "Adam" }));
});
