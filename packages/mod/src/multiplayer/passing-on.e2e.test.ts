// A multiplayer session through one computer's runner, end to end (isoplan-app#530): the runner's worker
// (dist/runner.js --worker) in a throwaway Claude folder, linked to a stand-in office that reads every
// message against the protocol, with two sessions whose hooks modules this test is (pipe/client.ts):
// an owner's and a colleague's. What the owner's says goes to the office only once it may, without
// secrets; what the office hands the colleague's reaches its hooks module, and the office is told once it
// is taken; an invitation reaches both, and what a session asks goes through the script's own code
// (main.ts), with the person's key where it must have it. Nothing opens a window or signs in.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { DataLayerMessageSchema, OfficeServerMessageSchema, PROTOCOL_VERSION, type MultiplayerFact } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { DataLayerLine } from "../lines.js";
import { relay } from "../pipe/client.js";
import { personOnlyText } from "./answer-text.js";
import { runMultiplayer } from "./main.js";
import type { MultiplayerRequest } from "./request.js";

vi.setConfig({ testTimeout: 90000 });

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

async function until(check: () => boolean, what: string, said: () => string, ms = 40000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${said()}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

// A stand-in claude for the quiet check's fork: it answers the instructions, then the request, and keeps both.
const FAKE_CLAUDE = `
import fs from "node:fs";
const argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log("2.1.400 (Claude Code)"); process.exit(0); }
if (!argv.includes("--fork-session")) process.exit(0);
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
let turn = 0, buf = "";
process.stdin.setEncoding("utf8").on("data", (piece) => {
  buf += piece;
  let nl;
  while ((nl = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    fs.appendFileSync(process.env.FAKE_ASKED, line + "\\n");
    process.stdout.write(JSON.stringify({ type: "result", subtype: "success", num_turns: 1, result: ++turn === 1 ? "ready" : '{"tell": "Adam added a refund button."}', usage }) + "\\n");
    if (turn === 2) setTimeout(() => process.exit(0), 50);
  }
});
`;

type Message = { type: string; [field: string]: unknown };
const v = PROTOCOL_VERSION;

async function office() {
  const connections: { ws: WebSocket; open: boolean; who: string; messages: Message[] }[] = [];
  const unread: unknown[] = [];
  const server = http.createServer((request, response) => {
    if (!request.url?.startsWith("/data-layer/repos")) return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "v1", repos: ["github.com/team/app"] }));
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) => {
    const c = { ws, open: true, who: "", messages: [] as Message[] };
    connections.push(c);
    ws.on("close", () => (c.open = false));
    ws.on("message", (data) => {
      const m = JSON.parse(String(data)) as Message;
      const read = DataLayerMessageSchema.safeParse(m);
      if (!read.success) unread.push([m.type, read.error.issues]);
      if (m.type === "runner") c.who = "runner";
      if (m.type === "hello") c.who = (m.session as string).slice("claude-code:".length);
      c.messages.push(m);
      if (m.type === "multiplayer-send-point") ws.send(JSON.stringify({ type: "multiplayer-answer", v, key: m.key, ok: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (wss.close(), server.closeAllConnections(), server.close(resolve))));
  // A session's own link is the one that sent its facts with its hooks module in it; a request's is never one.
  const link = (who: string) => connections.filter((c) => c.open && c.who === who && (who === "runner" || c.messages.some((m) => m.type === "full" && (m.facts as { session: { multiplayer?: true } }).session.multiplayer))).at(-1);
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`,
    link,
    unread,
    send: (who: string, m: Message) => link(who)!.ws.send(JSON.stringify(OfficeServerMessageSchema.parse({ v, ...m }))),
    all: (type: string) => connections.flatMap((c) => c.messages.filter((m) => m.type === type).map((m) => ({ who: c.who, m }))),
  };
}

test("one runner passes an owner's conversation on, hands a colleague's session what it hears, and carries out what each asks", async () => {
  const o = await office();
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const isoplanDir = path.join(claudeDir, "isoplan");
  const home = path.join(root, "home");
  const repo = path.join(root, "app");
  for (const dir of [home, repo, path.join(isoplanDir, "runner"), path.join(claudeDir, "projects", "-app")]) fs.mkdirSync(dir, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: repo, windowsHide: true });
  spawnSync("git", ["remote", "add", "origin", "https://github.com/team/app.git"], { cwd: repo, windowsHide: true });
  const transcript = (id: string) => path.join(claudeDir, "projects", "-app", `${id}.jsonl`);
  const write = (id: string, line: object, age = 0) => fs.appendFileSync(transcript(id), JSON.stringify({ cwd: repo, sessionId: id, timestamp: new Date(Date.now() - age * 1000).toISOString(), ...line }) + "\n");
  const typed = (uuid: string, text: string) => ({ type: "user", uuid, origin: { kind: "human" }, message: { role: "user", content: text } });
  const replied = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn" } });
  write("owner", typed("before", "BEFORE anyone joined"), 600);
  write("colleague", typed("c1", "What is this about?"), 600);
  write("colleague", replied("c2", "Refunds."), 599);

  const json = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value));
  json(path.join(claudeDir, ".claude.json"), { oauthAccount: { accountUuid: "acc-1", displayName: "Sam" } });
  json(path.join(isoplanDir, "config.json"), { servers: [{ label: "Office", server: o.url }], streamSeconds: 0.2 });
  json(path.join(isoplanDir, "runner.json"), { desktopApp: false, startAtLogin: false });
  json(path.join(isoplanDir, "pairing.json"), { accounts: {}, offices: { [o.url]: { "claude:acc-1": { server: o.url, credential: "cred", token: "token", tokenExpires: Date.now() + 86400000 } } } });
  const fake = path.join(root, "claude.js");
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const asked = path.join(root, "asked.jsonl");
  json(path.join(isoplanDir, "claude-binary.json"), { path: fake });

  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_|ISOPLAN_)/i.test(key)));
  const child = spawn(process.execPath, [path.join(modDir, "dist", "runner.js"), "--claude-dir", claudeDir, "--worker"], {
    cwd: claudeDir,
    env: { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, ISOPLAN_NO_OS_REGISTRATION: "1", FAKE_ASKED: asked },
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
  closing.push(async () => {
    const exited = new Promise((resolve) => child.on("exit", resolve));
    if (child.exitCode !== null) return;
    child.stdin.end();
    if ((await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))])) === false) child.kill("SIGKILL");
  });
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  vi.stubEnv("CLAUDE_CODE_PLUGIN_CACHE_DIR", "");

  let on = true;
  closing.push(() => (on = false));
  const hooks = (session: string) => {
    const lines: DataLayerLine[] = [];
    void relay({ claudeDir, hello: { session, cwd: repo, since: 1, messages: true, multiplayer: true, root: modDir, version: "0.0.0" }, out: (l) => void lines.push(l), goOn: () => on, startRunner: async () => "running", say: () => {}, retryMs: async () => 100 });
    return { lines, of: <T extends DataLayerLine["type"]>(type: T) => lines.filter((l): l is Extract<DataLayerLine, { type: T }> => l.type === type) };
  };
  const [owner, colleague] = [hooks("owner"), hooks("colleague")];
  const logs = path.join(isoplanDir, "logs");
  const log = () => (fs.existsSync(logs) ? fs.readdirSync(logs).map((f) => `${f}: ${fs.readFileSync(path.join(logs, f), "utf8")}`).join("\n") : "");
  const waitFor = (check: () => boolean, what: string) => until(check, what, () => `${JSON.stringify(o.unread)}\n${log()}`);
  await waitFor(() => !!o.link("owner") && !!o.link("colleague") && !!o.link("runner"), "both sessions and the runner linked");

  // Until the office says a colleague is listening, nothing of the conversation goes.
  write("owner", replied("invited", "INVITED but not joined"), 30);
  const fact = (more: Partial<MultiplayerFact>): MultiplayerFact => ({ id: "mp-1", role: "owner", other: "Sam", state: "live", listening: true, liveSeconds: 10, ...more });
  o.send("owner", { type: "multiplayer-state", sessions: [fact({ passOn: {} })] });
  o.send("colleague", { type: "multiplayer-state", sessions: [fact({ role: "colleague", other: "Adam", view: "the limits" })] });
  await waitFor(() => owner.of("multiplayer-state").length > 0 && colleague.of("multiplayer-state").length > 0, "each hooks module has its state");
  expect(owner.of("multiplayer-state")[0]).toMatchObject({ server: o.url, label: "Office" });
  const key = "ghp_" + "a1B2".repeat(9);
  write("owner", typed("o1", "Add a refund button"));
  write("owner", typed("o2", `use ${key}`));
  write("owner", replied("o3", "Done."));
  type Said = { id: string; text?: string; withheld?: true };
  const said = () => o.all("multiplayer-said").flatMap(({ m }) => m.said as Said[]);
  await waitFor(() => said().some((s) => s.id === "o3") && o.all("multiplayer-said").some(({ m }) => m.turnEnded), "the conversation passed on");
  expect(said().map((s) => [s.id, s.text ?? s.withheld])).toEqual([["o1", "Add a refund button"], ["o2", true], ["o3", "Done."]]);
  expect(new Set(o.all("multiplayer-said").map(({ who }) => who))).toEqual(new Set(["owner"]));

  // The office hands it to the colleague's session, whose hooks module says what went in.
  o.send("colleague", { type: "multiplayer-heard", multiplayer: "mp-1", said: [{ id: "o1", from: "owner", at: "2026-12-25T12:00:00.000Z", text: "Add a refund button" }], turnEnded: true });
  await waitFor(() => colleague.of("multiplayer-heard").length > 0, "the colleague's hooks module has it");
  // Its person is away and nothing was taken, so a fork of the session looks it over, and what it finds goes to the hooks module.
  await waitFor(() => colleague.of("multiplayer-tell").length > 0, "the quiet check's finding");
  expect(colleague.of("multiplayer-tell")).toMatchObject([{ server: o.url, multiplayer: "mp-1", text: "Adam added a refund button." }]);
  const [instructions, request] = fs.readFileSync(asked, "utf8").split("\n");
  expect(instructions).toContain(String.raw`\n> the limits\n`);
  expect(request).toContain("> Add a refund button");
  expect(o.all("multiplayer-heard-taken")).toEqual([]);
  fs.writeFileSync(colleague.of("multiplayer-heard")[0]!.file, JSON.stringify({ until: "o1" }));
  await waitFor(() => o.all("multiplayer-heard-taken").length > 0, "the office told it was taken");
  expect(o.all("multiplayer-heard-taken")).toMatchObject([{ who: "colleague", m: { multiplayer: "mp-1", until: "2026-12-25T12:00:00.000Z" } }]);

  // Asked through the script's code.
  const ask = (session: string, request: MultiplayerRequest) => runMultiplayer(["--session", session, "--cwd", repo], JSON.stringify(request), claudeDir);
  const point = await ask("colleague", { do: "send-point", server: o.url, key: "toolu_1", multiplayer: "mp-1", kind: "heads-up", text: "PRIVATE words about the limit" });
  expect(point).toMatchObject({ code: 0, text: expect.stringContaining("sent to the owner's agent") });
  expect(o.all("multiplayer-send-point")).toMatchObject([{ who: "colleague", m: { key: "toolu_1", kind: "heads-up" } }]);
  expect(await ask("owner", { do: "point-shown", server: o.url, point: "mpp-1", revision: 1 })).toEqual({ text: "", code: 0 });
  await waitFor(() => o.all("multiplayer-point-shown").length > 0, "the office told the point was shown");

  // An invitation reaches this computer's person in every session, and only they answer it.
  o.send("runner", { type: "multiplayer-invitations", waiting: [{ id: "mp-2", from: "Sam", project: "github.com/team/app", title: "Login", summary: "Adds a login." }] });
  await waitFor(() => owner.of("multiplayer-invitations").length > 0 && colleague.of("multiplayer-invitations").length > 0, "the invitation in both sessions");
  const join = (personKey: string) => ask("owner", { do: "answer-invitation", server: o.url, personKey, multiplayer: "mp-2", answer: "decline" });
  for (const wrong of ["", colleague.of("settings-key")[0]!.key]) expect(await join(wrong)).toEqual({ text: personOnlyText(), code: 2 });
  expect(o.all("multiplayer-invitation-answer")).toEqual([]);
  expect(await join(owner.of("settings-key")[0]!.key)).toMatchObject({ code: 0 });
  await waitFor(() => o.all("multiplayer-invitation-answer").length > 0, "the answer on the runner's link");
  expect(o.all("multiplayer-invitation-answer")).toMatchObject([{ who: "runner", m: { multiplayer: "mp-2", answer: "decline" } }]);

  // Nothing the office couldn't read, and none of the words in the logs.
  expect(o.unread).toEqual([]);
  expect(log()).not.toMatch(/PRIVATE|refund|BEFORE|INVITED|ghp_/);
});

test("the script says so when the runner isn't there, or the session has no hooks module connected, and never repeats the request", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const args = ["--session", "s1", "--cwd", "C:/w"];
  const request = JSON.stringify({ do: "send-point", text: "PRIVATE" });
  const told = await runMultiplayer(args, request, claudeDir);
  expect(told).toMatchObject({ code: 2, text: expect.stringContaining("isn't running") });
  expect(told.text).not.toContain("PRIVATE");
  expect((await runMultiplayer(args, "not json PRIVATE", claudeDir)).code).toBe(2);
  expect((await runMultiplayer([], request, claudeDir)).code).toBe(2);
});
