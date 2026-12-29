// A person's profile end to end, with the built programs as an install copies them into place: the
// Isoplan app on node, on a computer with no office, a made-up Claude folder, and a stand-in for
// accounts. The dialog's program alone is stood in for, by a module loaded before connect.mjs, so no
// window opens.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, test } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { installWake } from "../install/install.js";
import { reply } from "../usage/claude/fixture.js";
import { fakeAccounts } from "./fake-accounts.js";
import { profileDir, profileFiles } from "./folder.js";

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

// Answers the question with Connect, and every notice with OK, keeping what they said.
const DIALOG = `
import child_process from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = child_process.spawn;
child_process.spawn = (file, args, options) => {
  if (!["powershell.exe", "osascript", "zenity"].includes(file)) return real(file, args, options);
  fs.appendFileSync(process.env.SAID, (options.env.ISOPLAN_DIALOG_TEXT ?? args.join("\\n")) + "\\n");
  return real(process.execPath, ["-e", file === "osascript" ? "console.log('connect')" : ""], { ...options, env: { ...process.env, NODE_OPTIONS: "" } });
};
syncBuiltinESMExports();
`;

async function computer(accounts: string) {
  const root = tempRoot();
  const [home, claudeDir] = [path.join(root, "home"), path.join(root, "claude")];
  const isoplan = path.join(claudeDir, "isoplan");
  for (const dir of [home, isoplan, path.join(claudeDir, "projects", "-made-up")]) fs.mkdirSync(dir, { recursive: true });
  const config = (more = {}) => fs.writeFileSync(path.join(isoplan, "config.json"), JSON.stringify({ accounts, ...more }));
  config();
  const paths = { claudeDir, settings: path.join(claudeDir, "settings.json"), plugins: path.join(claudeDir, "plugins"), managed: path.join(root, "managed"), pluginDirs: [] };
  await installWake(paths, path.join(modDir, "dist", "data-layer.js"), path.join(modDir, "dist", "wake.js"), { runnerFrom: modDir });
  const installed = path.join(isoplan, "runner", "app", "dist");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: path.join(root, "codex"), HOME: home, USERPROFILE: home, ISOPLAN_NO_OS_REGISTRATION: "1", CLAUDE_CODE_PLUGIN_CACHE_DIR: "" };
  const dialog = path.join(root, "dialog.mjs");
  const said = path.join(root, "said.txt");
  fs.writeFileSync(dialog, DIALOG);
  const files = profileFiles(profileDir(claudeDir));
  return {
    config,
    files,
    said: () => fs.readFileSync(said, "utf8"),
    log: () => fs.readFileSync(path.join(isoplan, "logs", "runner.log"), "utf8"),
    /** A session a person had on `day`, which a script's run of the same day isn't. */
    session(id: string, day: string) {
      const file = (name: string, entrypoint: string) => {
        const said = reply(`msg-${name}`, `${day}T12:00:00.000Z`, { written: 7, entrypoint, calls: [{ id: `t-${name}`, name: "Skill", input: { skill: "made-up-skill" } }] });
        const used = { type: "user", uuid: `u-${name}`, timestamp: `${day}T12:00:01.000Z`, entrypoint, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t-${name}`, content: "ok" }] } };
        fs.writeFileSync(path.join(claudeDir, "projects", "-made-up", `${name}.jsonl`), [said, used].map((l) => JSON.stringify({ ...l, sessionId: name }) + "\n").join(""));
      };
      file(id, "cli");
      file(`${id}-script`, "sdk-cli");
    },
    /** The app as it runs, its supervisor and the worker under it, so a link finds it running; the function returned ends both. */
    app(): () => Promise<void> {
      const child = spawn(process.execPath, [path.join(installed, "runner.mjs"), "--claude-dir", claudeDir], { cwd: claudeDir, env, stdio: "ignore", windowsHide: true, detached: process.platform !== "win32" });
      const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
      const stop = async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
        else process.kill(-child.pid!, "SIGKILL");
        await exited;
      };
      closing.push(stop);
      return stop;
    },
    connect: (code: string) =>
      new Promise<string>((resolve) => {
        const child = spawn(process.execPath, [path.join(installed, "connect.mjs"), "--wait", `isoplan://profile?code=${code}`], { env: { ...env, SAID: said, NODE_OPTIONS: `--import=${pathToFileURL(dialog).href}` }, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
        let out = "";
        child.stdout.on("data", (chunk) => (out += String(chunk)));
        child.on("close", () => resolve(out.trim()));
      }),
  };
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const soon = { timeout: 45000, interval: 100 };

test("with no office: it counts and asks nobody; connected, it sends; it follows a tick; and a deleted profile ends all of it", { timeout: 240000 }, async () => {
  const accounts = await fakeAccounts();
  const c = await computer(accounts.origin);
  c.session("one", daysAgo(3));
  c.session("two", daysAgo(2));

  let stop = c.app();
  await expect.poll(() => fs.existsSync(c.files.totals), soon).toBe(true);
  // Its next look passes too.
  await new Promise((r) => setTimeout(r, 17000));
  expect(accounts.requests).toEqual([]);

  expect(await c.connect(accounts.code())).toMatch(/connected/i);
  expect(c.said()).toContain(accounts.account.email);
  await expect.poll(() => accounts.totals().length, soon).toBeGreaterThan(0);
  const [kept] = [...accounts.days.values()];
  await expect.poll(() => kept!.get(daysAgo(2))?.agents["claude-code"]?.started, soon).toBe(1);
  expect(kept!.get(daysAgo(3))?.agents["claude-code"]).toMatchObject({ started: 1, active: 1 });
  expect(kept!.get(daysAgo(2))!.skills ?? {}).toEqual({});
  const { key } = JSON.parse(fs.readFileSync(c.files.account, "utf8")) as { key: string };
  await stop();

  accounts.ticks = { version: 2, repos: [], skills: ["made-up-skill"] };
  stop = c.app();
  await expect.poll(() => accounts.ticksDone, soon).toBe(2);
  expect([...accounts.days.values()][0]!.get(daysAgo(2))!.skills).toEqual({ "made-up-skill": 1 });
  await stop();

  // Off, accounts keeps nothing more; the computer goes on asking.
  accounts.on = false;
  c.session("three", daysAgo(1));
  let asked = accounts.requests.length;
  stop = c.app();
  await expect.poll(() => accounts.requests.length, soon).toBeGreaterThan(asked);
  expect([...accounts.days.values()][0]!.has(daysAgo(1))).toBe(false);
  await stop();

  accounts.end(key, "profile-deleted");
  asked = accounts.requests.length;
  stop = c.app();
  await expect.poll(() => fs.existsSync(c.files.account), soon).toBe(false);
  await expect.poll(() => [c.files.totals, c.files.history, c.files.computer].filter((f) => fs.existsSync(f)), soon).toEqual([]);
  expect(accounts.requests.length).toBe(asked + 1);
  expect(accounts.refusals).toEqual([]);
  expect(c.log()).not.toContain("made-up-skill");
  await stop();
});

test("an office added while it runs with none is linked to without a restart, and offered a profile only once it says it takes that", { timeout: 90000 }, async () => {
  const accounts = await fakeAccounts();
  const c = await computer(accounts.origin);
  c.session("one", daysAgo(2));
  fs.mkdirSync(path.dirname(c.files.offer), { recursive: true });
  fs.writeFileSync(c.files.offer, JSON.stringify({ v: 1, since: daysAgo(5) }));
  c.app();
  await expect.poll(() => fs.existsSync(c.files.totals), soon).toBe(true);
  const office = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  closing.push(() => new Promise((resolve) => (office.clients.forEach((ws) => ws.terminate()), office.close(resolve))));
  await new Promise((resolve) => office.on("listening", resolve));
  const types: string[] = [];
  const linked = new Promise<WebSocket>((resolve) => office.on("connection", (ws) => (ws.on("message", (data) => types.push((JSON.parse(String(data)) as { type: string }).type)), resolve(ws))));
  c.config({ profileOfferDays: 1, servers: [{ label: "late", server: `ws://127.0.0.1:${(office.address() as { port: number }).port}/data-layer` }] });
  const ws = await linked;
  const sharing = { type: "session-sharing", v: 1, default: true, required: true };
  ws.send(JSON.stringify(sharing)); // as a server from before the offer does
  await new Promise((r) => setTimeout(r, 1500));
  expect(types).toContain("runner");
  expect(types.filter((t) => t.startsWith("profile"))).toEqual([]);
  ws.send(JSON.stringify({ ...sharing, profileOffers: true }));
  await expect.poll(() => types.filter((t) => t.startsWith("profile")), soon).toEqual(["profile-offered"]);
  expect(accounts.requests).toEqual([]);
});
