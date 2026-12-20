// The runner's pipe (ADR 0007 step 2) on a real pipe: a named pipe with a name of its own for each
// test on Windows (a Unix socket elsewhere), in a throwaway config folder. The hooks module's end
// (client.ts) against the runner's (server.ts), and the ask_earlier_session script (dist/ask.js, rebuilt with
// every change) against the runner's, and the ask_expert and employee builder's tools' scripts' runAskExpert and runBuilderTool, in this process.

import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { DataLayerLine, SessionNotice } from "../lines.js";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { runAskExpert } from "../ask/expert-main.js";
import { runBuilderTool } from "../builder-tool/main.js";
import { BUILDER_TOOL_NO_ANSWER } from "../builder-tool/text.js";
import { relay } from "./client.js";
import { askNotices } from "./notices.js";
import { closeSession, openPipe, pipeAddress, pipeInfoPath, preparePipe, proofOf, readLines, readPipeInfo, writeLine, writePipeInfo, type Woken } from "./pipe.js";
import { createPipeServer, keeps, KEYS_ONLY_TEXT, type PipeServer } from "./server.js";
import { runSettings, RUNNER_TOO_OLD_TEXT } from "../settings/main.js";
import type { SettingsChange } from "../settings/office.js";

vi.setConfig({ testTimeout: 20000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

async function until(check: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** The runner's end in a throwaway config folder, recording each change it reports and each ask. */
async function runnerEnd(claudeDir = path.join(tempRoot(), "claude")) {
  const changes: string[] = [];
  const asked: unknown[] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: (s) => void changes.push(s), ask: async (request) => (asked.push(request), { text: `answered: ${request.question}` }) });
  closing.push(() => server.close());
  return { claudeDir, server, changes, asked };
}

/** A hooks module's end for session `session`, in this process, until `stop`. */
function hooksEnd(claudeDir: string, more: { session?: string; since?: number; version?: string; started?: () => string; env?: Record<string, string> } = {}) {
  const out: DataLayerLine[] = [];
  const keys: string[] = []; // the settings menu's keys the runner gave it (isoplan-app#513), kept apart from its other lines
  const said: string[] = [];
  let on = true;
  const started: number[] = [];
  const ended = relay({
    claudeDir,
    hello: { session: more.session ?? "s1", cwd: "C:/w/repo", since: more.since ?? 1, messages: true, root: modDir, version: more.version ?? "0.12.0", ...(more.env && { env: more.env }) },
    out: (line) => void (line.type === "settings-key" ? keys.push(line.key) : out.push(line)),
    goOn: () => on,
    startRunner: async () => (started.push(Date.now()), more.started?.() ?? "running"),
    say: (text) => void said.push(text),
    retryMs: async () => 50,
  });
  closing.push(async () => {
    on = false;
  });
  return { out, keys, ended, started, said };
}

/** A connection to the pipe at `address` that says `first` and collects what comes back, until it closes. */
function rawClient(address: string, first: unknown) {
  const got: unknown[] = [];
  const socket = net.connect(address);
  readLines(socket, (value) => void got.push(value));
  const closed = new Promise<void>((resolve) => socket.on("close", () => resolve()).on("error", () => {}));
  socket.on("connect", () => writeLine(socket, first));
  return { socket, got, closed };
}

test("pipe: each worker's pipe has a name of its own: a named pipe on Windows, a socket in the user's own isoplan folder on macOS and Linux", () => {
  const dir = "C:\\Users\\ada\\.claude";
  expect(pipeAddress(dir, "win32", () => "abc")).toBe("\\\\.\\pipe\\isoplan-runner-abc");
  expect(pipeAddress("/Users/ada/.claude", "darwin", () => "abc")).toBe("/Users/ada/.claude/isoplan/pipe/runner-abc.sock");
  expect(pipeAddress("/home/ada/.claude", "linux", () => "abc")).toBe("/home/ada/.claude/isoplan/pipe/runner-abc.sock");
  for (const platform of ["win32", "darwin", "linux"] as const) expect(pipeAddress("/home/ada/.claude", platform)).not.toBe(pipeAddress("/home/ada/.claude", platform));
  // Short enough for a Unix socket's path (104 bytes on macOS) under a usual home.
  expect(pipeAddress("/Users/someone-long/.claude", "darwin").length).toBeLessThan(104);
});

test("pipe: a worker's pipe that closes leaves the next worker's alone (a runner replaced mid-session)", async () => {
  const before = await runnerEnd();
  const after = await runnerEnd(before.claudeDir);
  expect(after.server.address).not.toBe(before.server.address);
  await before.server.close();
  const info = (await readPipeInfo(before.claudeDir))!;
  expect(info.address).toBe(after.server.address);
  expect(await openPipe(info, () => {})).not.toBeNull();
});

test("pipe: the runner proves it knows the token before a client sends it; a pipe that can't is dropped, and is sent nothing", async () => {
  const { claudeDir, server } = await runnerEnd();
  const info = (await readPipeInfo(claudeDir))!;
  const hi = rawClient(info.address, { type: "hi", v: 1, nonce: "n-1" });
  await until(() => hi.got.length > 0);
  expect(hi.got).toEqual([{ type: "proof", proof: proofOf(info.token, "n-1") }]);
  hi.socket.destroy();

  // A pipe of another user's under the name pipe.json gives, which answers without the token.
  const impostor = await runnerEnd(path.join(tempRoot(), "other"));
  const heard: unknown[] = [];
  const stray = net.createServer((socket) => {
    socket.on("error", () => {});
    readLines(socket, (value) => {
      heard.push(value);
      writeLine(socket, { type: "proof", proof: "0".repeat(64) });
    });
  });
  const strayAddress = pipeAddress(path.join(tempRoot(), "stray"));
  await preparePipe(strayAddress);
  await new Promise<void>((resolve) => stray.listen(strayAddress, resolve));
  closing.push(() => new Promise((resolve) => stray.close(resolve)));
  expect(await openPipe({ address: strayAddress, token: info.token }, () => {})).toBeNull();
  // Another runner's, with another token.
  expect(await openPipe({ address: impostor.server.address, token: info.token }, () => {})).toBeNull();
  expect(heard).toEqual([{ type: "hi", v: 1, nonce: expect.stringMatching(/^[0-9a-f]{32}$/) }]);

  // A hooks module's end that pipe.json sends there says hello to it never, and the runner is down for it.
  const lost = path.join(tempRoot(), "lost");
  await writePipeInfo(lost, { address: strayAddress, token: info.token });
  const end = hooksEnd(lost);
  await until(() => end.started.length >= 2);
  expect(heard.length).toBeGreaterThan(1);
  expect(heard.every((m) => (m as { type: string }).type === "hi")).toBe(true);
  expect(end.out).toEqual([{ type: "runner", state: "down" }]);
  expect(server.hooked("s1")).toBeNull();
});

test("pipe: a token of 64 characters, some not ASCII, is refused without taking the runner down", async () => {
  const { claudeDir, server } = await runnerEnd();
  const info = (await readPipeInfo(claudeDir))!;
  const odd = rawClient(info.address, { type: "hello", v: 1, token: "é" + "0".repeat(63), session: "s1", cwd: "C:/w", since: 1, messages: true, root: "C:/p", version: "0.12.0" });
  await odd.closed;
  expect(server.hooked("s1")).toBeNull();
  hooksEnd(claudeDir);
  await until(() => !!server.hooked("s1"));
});

test("pipe: a runner that won't start is said with a line of its own, and in the session's log, each time that changes", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  let result = "held-off";
  const end = hooksEnd(claudeDir, { started: () => result });
  await until(() => end.started.length >= 3);
  expect(end.out).toEqual([
    { type: "runner", state: "down" },
    { type: "runner", state: "down", held: "held-off" },
  ]);
  expect(end.said).toEqual(["Isoplan's runner is holding off for now (runner.log says why), so this session isn't reported until it starts again"]);
  result = "not-installed";
  await until(() => end.out.length === 3);
  expect(end.out[2]).toEqual({ type: "runner", state: "down", held: "not-installed" });
  result = "started";
  await until(() => end.out.length === 4);
  expect(end.out[3]).toEqual({ type: "runner", state: "down" });
  expect(end.said).toHaveLength(2);
});

test("pipe: the session's own plugin folders and update switches go with its hello", async () => {
  const { claudeDir, server } = await runnerEnd();
  hooksEnd(claudeDir, { env: { CLAUDE_CODE_PLUGIN_DIRS: "C:/p", DISABLE_AUTOUPDATER: "1" } });
  await until(() => !!server.hooked("s1"));
  expect(server.hooked("s1")!.env).toEqual({ CLAUDE_CODE_PLUGIN_DIRS: "C:/p", DISABLE_AUTOUPDATER: "1" });
});

test("pipe: of two hooks modules for a session, a newer version's keeps it, and of one version the later window's", () => {
  expect(keeps({ version: "0.12.0", since: 1 }, { version: "0.11.1", since: 9 })).toBe(true);
  expect(keeps({ version: "0.11.1", since: 9 }, { version: "0.12.0", since: 1 })).toBe(false);
  expect(keeps({ version: "0.12.0", since: 9 }, { version: "0.12.0", since: 1 })).toBe(true);
  expect(keeps({ version: "0.12.0", since: 1 }, { version: "0.12.0", since: 9 })).toBe(false);
});

test("pipe: the runner writes where its pipe is with a token; a hello without that token is refused and registers nothing", async () => {
  const { claudeDir, server, changes } = await runnerEnd();
  const info = (await readPipeInfo(claudeDir))!;
  expect(info.address).toBe(server.address);
  expect(info.token).toMatch(/^[0-9a-f]{64}$/);
  if (process.platform !== "win32") expect(fs.statSync(pipeInfoPath(claudeDir)).mode & 0o777).toBe(0o600);
  const socket = net.connect(info.address);
  const closed = new Promise((resolve) => socket.on("close", resolve).on("error", () => {}));
  socket.on("connect", () => writeLine(socket, { type: "hello", v: 1, token: "0".repeat(64), session: "s1", cwd: "C:/w", since: 1, messages: true, root: "C:/p", version: "0.12.0" }));
  await closed;
  expect(server.hooked("s1")).toBeNull();
  expect(changes).toEqual([]);
});

test("pipe: a hooks module's end registers its session and is sent that session's lines alone; another window's later one takes the session and the first is told", async () => {
  const { claudeDir, server, changes } = await runnerEnd();
  const first = hooksEnd(claudeDir, { since: 1 });
  const other = hooksEnd(claudeDir, { session: "s2" });
  await until(() => !!server.hooked("s1") && !!server.hooked("s2"));
  expect(server.hooked("s1")).toMatchObject({ session: "s1", cwd: "C:/w/repo", since: 1, messages: true, root: modDir, version: "0.12.0" });
  const status: DataLayerLine = { type: "status", server: "ws://office/data-layer", label: "dev", state: "connected" };
  server.hooked("s1")!.send(status);
  await until(() => first.out.length > 0);
  expect(first.out).toEqual([status]);
  expect(other.out).toEqual([]);

  const later = hooksEnd(claudeDir, { since: 2 });
  expect(await first.ended).toBe("superseded");
  expect(first.out.at(-1)).toEqual({ type: "superseded", reason: "window" });
  await until(() => server.hooked("s1")?.since === 2);
  // An older version's, for the same session, is told a newer version has it, and the later one keeps it.
  const older = hooksEnd(claudeDir, { since: 3, version: "0.11.1" });
  expect(await older.ended).toBe("superseded");
  expect(older.out).toEqual([{ type: "superseded", reason: "newer" }]);
  expect(server.hooked("s1")?.since).toBe(2);
  expect(changes.filter((s) => s === "s1")).toEqual(["s1", "s1"]);

  expect(later.out).toEqual([]);
});

test("pipe: a hooks module's connection that goes leaves no registration behind, and the runner hears of it", async () => {
  const { claudeDir, server, changes } = await runnerEnd();
  const info = (await readPipeInfo(claudeDir))!;
  const socket = net.connect(info.address);
  socket.on("connect", () => writeLine(socket, { type: "hello", v: 1, token: info.token, session: "s1", cwd: "C:/w", since: 1, messages: false, root: "C:/p", version: "0.12.0" }));
  await until(() => !!server.hooked("s1"));
  const closed = server.hooked("s1")!.closed;
  socket.destroy();
  await closed;
  await until(() => server.hooked("s1") === null);
  expect(changes).toEqual(["s1", "s1"]);
});

test("pipe: when the runner goes, the hooks module's end says so once, starts it, and tries again; with the runner back it says hello afresh", async () => {
  const before = await runnerEnd();
  const end = hooksEnd(before.claudeDir);
  await until(() => !!before.server.hooked("s1"));
  await before.server.close();
  await until(() => end.out.some((l) => l.type === "runner"));
  expect(end.out).toEqual([{ type: "runner", state: "down" }]);
  await until(() => end.started.length >= 3);
  // Still down: said once.
  expect(end.out).toEqual([{ type: "runner", state: "down" }]);

  // A runner started again: a pipe of its own, with a token of its own.
  const after = await runnerEnd(before.claudeDir);
  expect(after.server.address).not.toBe(before.server.address);
  await until(() => !!after.server.hooked("s1"));
  expect(end.out).toEqual([
    { type: "runner", state: "down" },
    { type: "runner", state: "up" },
  ]);
  expect(after.changes).toEqual(["s1"]);
});

/** dist/ask.js run as the hooks module runs it, for session s1, in the config folder `claudeDir`. */
let lastExit: number | null = null;
const askScript = (claudeDir: string, question: string, cwd = "C:/w/repo") =>
  new Promise<string>((resolve) => {
    const child = execFile(process.execPath, [path.join(modDir, "dist", "ask.js"), "--session", "s1", "--cwd", cwd, "--server", "ws://office/data-layer", "--key", "toolu_1"], { env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }, windowsHide: true }, (err, stdout) => {
      lastExit = err ? Number((err as { code?: number }).code) : 0;
      resolve(stdout.trim());
    });
    child.stdin!.end(question);
  });

test("pipe: the ask_earlier_session script asks through the runner only for a session whose hooks module is connected; with no runner it says to carry on", async () => {
  const { claudeDir, server, asked } = await runnerEnd();
  expect(await askScript(claudeDir, "Why?")).toBe("The earlier session can't be asked from here: this session isn't connected to Isoplan's runner. Carry on without the answer.");
  expect(lastExit).toBe(2);
  expect(asked).toEqual([]);
  hooksEnd(claudeDir);
  await until(() => !!server.hooked("s1"));
  expect(await askScript(claudeDir, "Why?")).toBe("answered: Why?");
  expect(lastExit).toBe(0);
  expect(asked).toEqual([{ type: "ask", v: 1, token: (await readPipeInfo(claudeDir))!.token, session: "s1", cwd: "C:/w/repo", servers: ["ws://office/data-layer"], key: "toolu_1", question: "Why?" }]);
  // Asked as the session its hooks module registered, in that session's folder, whatever folder the ask names.
  expect(await askScript(claudeDir, "Where?", "C:/elsewhere")).toBe("answered: Where?");
  expect(asked.at(-1)).toMatchObject({ cwd: "C:/w/repo" });
  await server.close();
  expect(await askScript(claudeDir, "Why?")).toBe("The earlier session can't be asked right now: this session can't reach Isoplan's runner on this machine. Carry on without the answer.");
  expect(lastExit).toBe(2);
});

test("pipe: a question for an expert is answered only for a session whose hooks module is connected, in its folder; a malformed one, or one to a runner without experts, closes the connection", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const asked: unknown[] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), askExpert: async (request) => (asked.push(request), { text: `answered: ${request.question}` }) });
  closing.push(() => server.close());
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  closing.push(async () => vi.unstubAllEnvs());
  const argv = ["--session", "s1", "--cwd", "C:/elsewhere", "--expert", "reporting", "--key", "k1", "--server", "ws://office/data-layer"];
  expect(await runAskExpert(argv, "How?")).toEqual({ text: "Expert reporting, question k1: Isoplan's runner can't be reached on this machine: this session isn't connected to it, so nothing was sent. Explore this yourself (EXPERT_RUNNER_UNREACHABLE)", code: 2 });
  expect(asked).toEqual([]);

  const { token } = (await readPipeInfo(claudeDir))!;
  const hooks = rawClient(server.address, { type: "hello", v: 1, token, session: "s1", cwd: "C:/w/repo", since: 1, messages: true, experts: true, root: "C:/p", version: "0.14.0" });
  await until(() => !!server.hooked("s1"));
  expect(server.hooked("s1")!.experts).toBe(true);
  expect(await runAskExpert(argv, "How?")).toEqual({ text: "answered: How?", code: 0 });
  expect(asked).toEqual([{ type: "ask-expert", v: 1, token, session: "s1", cwd: "C:/w/repo", servers: ["ws://office/data-layer"], expert: "reporting", question: "How?", blocking: false, key: "k1" }]);

  const malformed = rawClient(server.address, { type: "ask-expert", v: 1, token, session: "s1", cwd: "C:/w", servers: [], expert: "reporting", question: "How?", key: "k2" });
  await malformed.closed;
  expect(malformed.got).toEqual([]);
  expect(asked).toHaveLength(1);
  hooks.socket.destroy();

  // A runner from before experts: the question goes nowhere, and a hooks module's hello without `experts` says it has none.
  const older = await runnerEnd();
  hooksEnd(older.claudeDir);
  await until(() => !!older.server.hooked("s1"));
  expect(older.server.hooked("s1")!.experts).toBe(false);
  const ask = rawClient(older.server.address, { type: "ask-expert", v: 1, token: (await readPipeInfo(older.claudeDir))!.token, session: "s1", cwd: "C:/w", servers: [], expert: "reporting", question: "How?", blocking: true, key: "k3" });
  await ask.closed;
  expect(ask.got).toEqual([]);
});

test("pipe: an employee builder's tool is called only for a session whose hooks module is connected, in its folder, with what the agent gave; a runner without the tools closes the connection, and the agent is told to update Isoplan", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const called: unknown[] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), builderTool: async (request) => (called.push(request), request.tool === "read_job" ? { text: "The job as you have it, at rev 3." } : { text: "Name the employee.", failed: true }) });
  closing.push(() => server.close());
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  closing.push(async () => vi.unstubAllEnvs());
  const argv = (tool: string) => ["--session", "s1", "--cwd", "C:/elsewhere", "--tool", tool];
  expect(await runBuilderTool(argv("read_job"), '{"employee":"e-1"}')).toEqual({ text: "Nothing was sent: Isoplan couldn't reach the office (this session isn't connected to Isoplan's runner). Try again later.", code: 2 });
  expect(called).toEqual([]);

  const { token } = (await readPipeInfo(claudeDir))!;
  const hooks = rawClient(server.address, { type: "hello", v: 1, token, session: "s1", cwd: "C:/w/repo", since: 1, root: "C:/p", version: "0.14.0" });
  await until(() => !!server.hooked("s1"));
  expect(await runBuilderTool(argv("read_job"), '{"employee":"e-1"}')).toEqual({ text: "The job as you have it, at rev 3.", code: 0 });
  expect(called).toEqual([{ type: "builder-tool", v: 1, token, session: "s1", cwd: "C:/w/repo", tool: "read_job", input: { employee: "e-1" } }]);
  expect(await runBuilderTool(argv("check_job"), "{}")).toEqual({ text: "Name the employee.", code: 2 });
  hooks.socket.destroy();

  const older = await runnerEnd();
  hooksEnd(older.claudeDir);
  await until(() => !!older.server.hooked("s1"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", older.claudeDir);
  expect(await runBuilderTool(argv("read_job"), "{}")).toEqual({ text: BUILDER_TOOL_NO_ANSWER, code: 2 });
});

test("pipe: an office's settings change only with the key the runner gave the session's hooks module, down its own pipe: the settings script run as the agent would run it, with no key or another session's, is refused and changes nothing; a runner from before settings leaves it unanswered (isoplan-app#513)", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const made: unknown[] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), settingsChange: async (request) => (made.push(request.change), { text: "Revoked sam@team.com." }) });
  closing.push(() => server.close());
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  closing.push(async () => vi.unstubAllEnvs());
  const mine = hooksEnd(claudeDir);
  const other = hooksEnd(claudeDir, { session: "s2" });
  await until(() => mine.keys.length > 0 && other.keys.length > 0);
  expect(mine.keys[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(mine.keys[0]).not.toBe(other.keys[0]);
  expect(mine.out).toEqual([]);

  const revoke: SettingsChange = { op: "revoke", email: "sam@team.com" };
  const run = (key?: string) => runSettings(["--session", "s1", "--cwd", "C:/w/repo"], JSON.stringify({ server: "wss://office.example/data-layer", change: revoke, ...(key !== undefined && { key }) }));
  // As the agent would run it: no key, a made-up one, or another session's.
  for (const key of [undefined, "", "0".repeat(64), other.keys[0]!]) expect(await run(key)).toEqual({ text: JSON.stringify({ text: KEYS_ONLY_TEXT, failed: true }), code: 2 });
  expect(made).toEqual([]);
  // The band's own, from its hooks module.
  expect(await run(mine.keys[0])).toEqual({ text: JSON.stringify({ text: "Revoked sam@team.com." }), code: 0 });
  expect(made).toEqual([revoke]);

  const older = await runnerEnd();
  const olderHooks = hooksEnd(older.claudeDir);
  await until(() => olderHooks.keys.length > 0);
  vi.stubEnv("CLAUDE_CONFIG_DIR", older.claudeDir);
  expect(await run(olderHooks.keys[0])).toEqual({ text: JSON.stringify({ text: RUNNER_TOO_OLD_TEXT, failed: true }), code: 2 });
});

test("pipe: an expert's end is shown as written only once its line reached the script; a script that has gone gets none, so the end isn't acked", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const shown: boolean[] = [];
  let answer: () => void = () => {};
  const answered = new Promise<void>((r) => (answer = r));
  const server = await createPipeServer({
    claudeDir,
    log: () => {},
    onChange: () => {},
    ask: async () => ({ text: "" }),
    askExpert: async (request) => {
      if (request.key === "gone") await answered;
      return { text: `answered: ${request.question}`, shown: async (written) => void shown.push(written) };
    },
  });
  closing.push(() => server.close());
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  closing.push(async () => vi.unstubAllEnvs());
  const { token } = (await readPipeInfo(claudeDir))!;
  const hooks = rawClient(server.address, { type: "hello", v: 1, token, session: "s1", cwd: "C:/w/repo", since: 1, messages: true, experts: true, root: "C:/p", version: "0.14.0" });
  await until(() => !!server.hooked("s1"));

  expect(await runAskExpert(["--session", "s1", "--cwd", "C:/w/repo", "--expert", "reporting", "--key", "k1", "--server", "ws://office/data-layer"], "How?")).toEqual({ text: "answered: How?", code: 0 });
  await until(() => shown.length === 1);
  expect(shown).toEqual([true]);

  // The script is gone (its timeout, an interrupted call) before the answer comes.
  const script = rawClient(server.address, { type: "ask-expert", v: 1, token, session: "s1", cwd: "C:/w", servers: [], expert: "reporting", question: "Why?", blocking: true, key: "gone" });
  script.socket.on("connect", () => setTimeout(() => script.socket.destroy(), 50));
  await script.closed;
  answer();
  await until(() => shown.length === 2);
  expect(shown).toEqual([true, false]);
  hooks.socket.destroy();
});

test("pipe: the desktop app's close, and its end and remove, reach the runner only with the token, and are told whether the session closed; with no runner it is told nothing", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const asked: string[] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), close: async (id, remove) => (asked.push(remove ? `remove ${id}` : id), id === "claude-code:1") });
  closing.push(() => server.close());
  expect(await closeSession(claudeDir, "claude-code:1", 5000)).toBe(true);
  expect(await closeSession(claudeDir, "claude-code:1", 5000, true)).toBe(true);
  expect(await closeSession(claudeDir, "pid:9", 5000)).toBe(false);
  const wrong = rawClient(server.address, { type: "close", v: 1, token: "0".repeat(64), close: "claude-code:2" });
  await wrong.closed;
  expect(wrong.got).toEqual([]);
  expect(asked).toEqual(["claude-code:1", "remove claude-code:1", "pid:9"]);
  expect(await closeSession(path.join(tempRoot(), "none"), "claude-code:1", 5000)).toBeNull();
});

test("pipe: a wake reaches the runner only for a session whose hooks module is connected; the script exits 0 when the runner started the turn, 3 when it drives the session but couldn't now, 2 when it doesn't drive it; a script that has gone is let go (#359)", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const woken: [string, string][] = [];
  let hanging: AbortSignal | null = null;
  const server = await createPipeServer({
    claudeDir,
    log: () => {},
    onChange: () => {},
    ask: async () => ({ text: "" }),
    wake: async (session, text, gone) => {
      woken.push([session, text]);
      if (text !== "hang") return text === "not driven" ? "not-driven" : text === "busy" ? "not-now" : "woken";
      hanging = gone;
      return new Promise<Woken>((resolve) => gone.addEventListener("abort", () => resolve("not-now")));
    },
  });
  closing.push(() => server.close());
  const run = (text: string) => {
    let child!: ReturnType<typeof execFile>;
    const exited = new Promise<number>((resolve) => {
      child = execFile(process.execPath, [path.join(modDir, "dist", "ask.js"), "--session", "s1", "--cwd", "C:/w/repo", "--wake"], { env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }, windowsHide: true }, (err) => resolve(err ? Number((err as { code?: number }).code) : 0));
      child.stdin!.end(text);
    });
    return { child, exited };
  };
  const wake = (text: string) => run(text).exited;
  expect(await wake("Isoplan: a late answer")).toBe(2);
  expect(woken).toEqual([]);
  hooksEnd(claudeDir);
  await until(() => !!server.hooked("s1"));
  expect(await wake("Isoplan: a late answer")).toBe(0);
  expect(await wake("not driven")).toBe(2);
  expect(await wake("busy")).toBe(3);
  // The hooks module gave up on its script (its timeout): the runner is told, so it starts nothing.
  const killed = run("hang");
  await until(() => hanging !== null);
  killed.child.kill();
  await killed.exited;
  await until(() => hanging!.aborted);
  expect(woken.map(([, text]) => text)).toEqual(["Isoplan: a late answer", "not driven", "busy", "hang"]);
});

test("pipe: the pipe's end asks for its session's notices as it starts, answered whether or not the session is registered; with no runner it waits for the machine's start and tries again until the wait is up; a runner from before notices leaves it unanswered (isoplan-app#469)", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const notices: SessionNotice[] = [{ kind: "handover-waiting", server: "ws://office/data-layer", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: true }];
  const out: DataLayerLine[] = [];
  const ask = (waitMs: number, started: Promise<unknown> = Promise.resolve()) => askNotices({ claudeDir, session: "s1", cwd: "C:/w/repo", out: (line) => void out.push(line), started, waitMs, retryMs: 50 });
  let started = false;
  expect(await ask(200, Promise.resolve().then(() => (started = true)))).toBe("timed-out");
  expect([started, out]).toEqual([true, []]);

  // The runner comes up during the wait.
  const asking = ask(10000);
  const asked: [string, string][] = [];
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), notices: async (session, cwd) => (asked.push([session, cwd]), notices) });
  closing.push(() => server.close());
  expect(await asking).toBe("answered");
  expect(out).toEqual([{ type: "notices", notices }]);
  expect(asked).toEqual([["s1", "C:/w/repo"]]);
  await server.close();

  await runnerEnd(claudeDir);
  expect(await ask(1000)).toBe("unanswered");
});

/** dist/ask.js --take, as the band's Take it runs it for session s1. */
const takeScript = (claudeDir: string, code: string) =>
  new Promise<{ said: string; exit: number }>((resolve) =>
    execFile(process.execPath, [path.join(modDir, "dist", "ask.js"), "--session", "s1", "--cwd", "C:/w/repo", "--take", code], { env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }, windowsHide: true }, (err, stdout) =>
      resolve({ said: stdout.trim(), exit: err ? Number((err as { code?: number }).code) : 0 }),
    ),
  );

test("pipe: the band's Take it reaches the runner only for a session whose hooks module is connected, says what came of the take, and is logged as it comes and with that (isoplan-app#469)", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const taken: [string, string][] = [];
  const logged: string[] = [];
  const server = await createPipeServer({
    claudeDir,
    log: (text) => void logged.push(text),
    onChange: () => {},
    ask: async () => ({ text: "" }),
    take: async (session, code) => (taken.push([session, code]), code === "K4P9-2QXA" ? { text: "Taking the handover." } : { text: "This handover isn't waiting for you any more.", failed: true }),
  });
  closing.push(() => server.close());
  expect(await takeScript(claudeDir, "K4P9-2QXA")).toEqual({ said: "This session isn't connected to Isoplan's runner yet: try again in a moment.", exit: 2 });
  hooksEnd(claudeDir);
  await until(() => !!server.hooked("s1"));
  expect(await takeScript(claudeDir, "K4P9-2QXA")).toEqual({ said: "Taking the handover.", exit: 0 });
  expect(await takeScript(claudeDir, "M7RT-3HWB")).toEqual({ said: "This handover isn't waiting for you any more.", exit: 2 });
  expect(taken).toEqual([
    ["s1", "K4P9-2QXA"],
    ["s1", "M7RT-3HWB"],
  ]);
  expect(logged.filter((l) => l.includes("take"))).toEqual([
    "the band of s1 asks to take the handover K4P9-2QXA",
    "take of K4P9-2QXA for s1 failed: This session isn't connected to Isoplan's runner yet: try again in a moment.",
    "the band of s1 asks to take the handover K4P9-2QXA",
    "take of K4P9-2QXA for s1: Taking the handover.",
    "the band of s1 asks to take the handover M7RT-3HWB",
    "take of M7RT-3HWB for s1 failed: This handover isn't waiting for you any more.",
  ]);
});

test("pipe: the band's remind-me-later reaches the runner with its handovers and time only for a session whose hooks module is connected, and says what came of it (isoplan-app#469)", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const hidden: [string[], number][] = [];
  const server = await createPipeServer({
    claudeDir,
    log: () => {},
    onChange: () => {},
    ask: async () => ({ text: "" }),
    remindLater: (ids, until) => (hidden.push([ids, until]), ids.includes("h1") ? { text: "Isoplan will remind you then." } : { text: "These handovers aren't waiting for you any more.", failed: true }),
  });
  closing.push(() => server.close());
  const remind = (...ids: string[]) =>
    new Promise<{ said: string; exit: number }>((resolve) =>
      execFile(process.execPath, [path.join(modDir, "dist", "ask.js"), "--session", "s1", "--cwd", "C:/w/repo", "--remind-later", "1800000000000", ...ids.flatMap((id) => ["--handover", id])], { env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }, windowsHide: true }, (err, stdout) =>
        resolve({ said: stdout.trim(), exit: err ? Number((err as { code?: number }).code) : 0 }),
      ),
    );
  expect(await remind("h1")).toEqual({ said: "This session isn't connected to Isoplan's runner yet: try again in a moment.", exit: 2 });
  hooksEnd(claudeDir);
  await until(() => !!server.hooked("s1"));
  expect(await remind("h1", "h2")).toEqual({ said: "Isoplan will remind you then.", exit: 0 });
  expect(await remind("h9")).toEqual({ said: "These handovers aren't waiting for you any more.", exit: 2 });
  expect(hidden).toEqual([
    [["h1", "h2"], 1800000000000],
    [["h9"], 1800000000000],
  ]);
});

test("pipe: a close the runner takes but never answers ends after the wait, as no answer", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const server = await createPipeServer({ claudeDir, log: () => {}, onChange: () => {}, ask: async () => ({ text: "" }), close: () => new Promise<boolean>(() => {}) });
  closing.push(() => server.close());
  expect(await closeSession(claudeDir, "claude-code:1", 300)).toBe("no answer");
});
