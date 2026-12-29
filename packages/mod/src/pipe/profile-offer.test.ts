import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { pluginState } from "../install/state.js";
import type { DataLayerLine } from "../lines.js";
import { profileDir, profileFiles } from "../profile/folder.js";
import { madeUpCounts } from "../profile/made-up-counts.js";
import { endOffer, offerShown, startOfferDays } from "../profile/offer.js";
import { writeWhole } from "../profile/whole-file.js";
import { watchProfileOffer } from "./profile-offer.js";

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

async function computer({ countUsage = true, folder = tempRoot() } = {}) {
  await startOfferDays(folder, new Date(2026, 11, 10));
  const count = () => writeWhole(profileFiles(folder).totals, madeUpCounts({ codex: { from: "2026-12-01", days: { "2026-12-10": { started: 3 } } } }, new Date()).totals);
  const watch = (session: string) => {
    const said: DataLayerLine[] = [];
    const stop = watchProfileOffer({ folder, session, settings: async () => ({ countUsage, profileOfferDays: 1 }), url: async () => "https://accounts.example/profile", out: (l) => void said.push(l), lookMs: 10, offeredLookMs: 10 });
    return { said, stop };
  };
  return { folder, count, watch };
}
const OFFER = { type: "profile-offer", sessions: 3, url: "https://accounts.example/profile" };
const ENDED = { type: "profile-offer-ended" };
const pause = () => new Promise((r) => setTimeout(r, 150));

test("every session is offered it as its day comes, until one shows it; that one keeps it until it ends", async () => {
  const c = await computer();
  const [a, b] = [c.watch("a"), c.watch("b")];
  await pause();
  expect([a.said, b.said]).toEqual([[], []]);
  await c.count();
  await expect.poll(() => [a.said, b.said]).toEqual([[OFFER], [OFFER]]);
  await offerShown(c.folder, "a");
  await expect.poll(() => b.said).toEqual([OFFER, ENDED]);
  const late = c.watch("late");
  await pause();
  expect(late.said).toEqual([]);
  expect(a.said).toEqual([OFFER]);
  await endOffer(c.folder);
  await expect.poll(() => a.said).toEqual([OFFER, ENDED]);
  await pause();
  expect([a.said.length, b.said.length, late.said.length]).toEqual([2, 2, 0]);
  for (const w of [a, b, late]) w.stop();
});

test("nothing is offered while counting is off", async () => {
  const c = await computer({ countUsage: false });
  await c.count();
  const a = c.watch("a");
  await pause();
  expect(a.said).toEqual([]);
  a.stop();
});

test("the built pipe's end offers it on a computer with no office, and hears dist/profile-offer.js end it", { timeout: 40000 }, async () => {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const plugins = path.join(claudeDir, "plugins");
  fs.mkdirSync(plugins, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, "isoplan"));
  const plugin = path.join(plugins, "cache", "isoplan", "isoplan", "1.0.0");
  for (const part of ["dist", "config.json", ".claude-plugin"]) fs.cpSync(path.join(modDir, part), path.join(plugin, part), { recursive: true });
  // The plugin is off for the computer, so this session starts no app and puts no desktop app in place.
  const settings = path.join(claudeDir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ enabledPlugins: { "isoplan@isoplan": false } }));
  fs.writeFileSync(path.join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "isoplan@isoplan": [{ scope: "user", installPath: plugin, version: "1.0.0" }] } }));
  expect(await pluginState({ claudeDir, plugins, managed: path.join(root, "managed"), pluginDirs: [] }, path.join(plugin, "dist", "data-layer.js"))).toBe("disabled");
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ accounts: "http://127.0.0.1:9", profileOfferDays: 1 }));
  await (await computer({ folder: profileDir(claudeDir) })).count();

  const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, HOME: root, USERPROFILE: root, ISOPLAN_NO_OS_REGISTRATION: "1", CLAUDE_CODE_PLUGIN_CACHE_DIR: "" };
  let said = "";
  const session = (id: string) => {
    said = "";
    const child = spawn(process.execPath, [path.join(plugin, "dist", "pipe.js"), "--session", id, "--cwd", root], { cwd: root, env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    closing.push(() => new Promise((resolve) => (child.on("exit", resolve), child.kill() || resolve(null))));
    child.stdout.on("data", (chunk) => (said += String(chunk)));
  };
  const offers = () => said.split("\n").filter((l) => l.includes('"profile-offer')).map((l) => JSON.parse(l) as unknown);
  const offer = { type: "profile-offer", sessions: 3, url: "http://127.0.0.1:9/profile" };
  const tell = (...args: string[]) => expect(spawnSync(process.execPath, [path.join(plugin, "dist", "profile-offer.js"), ...args], { env, windowsHide: true }).status).toBe(0);

  // Isoplan was taken out of Claude Code, where it was the only agent: what was counted is its own, and still offered.
  const [wake, agents] = ["wake.json", "agents-set-up.json"].map((name) => path.join(claudeDir, "isoplan", name)) as [string, string];
  fs.writeFileSync(wake, JSON.stringify({ disabled: true }));
  session("opted-out");
  await expect.poll(offers, { timeout: 15000 }).toEqual([offer]);
  await closing.pop()!();
  // It goes on for another agent, whose sessions these are.
  fs.writeFileSync(agents, JSON.stringify({ codex: { home: root, plugin } }));
  session("opted-out-beside-codex");
  await expect.poll(() => said, { timeout: 15000 }).toContain('"connection"');
  await new Promise((r) => setTimeout(r, 1000));
  expect(offers()).toEqual([]);
  await closing.pop()!();
  for (const file of [wake, agents]) fs.unlinkSync(file);

  session("s1");
  await expect.poll(offers, { timeout: 15000 }).toEqual([offer]);
  tell("shown", "--session", "s1");
  tell("ended", "--session", "s1");
  await expect.poll(offers, { timeout: 15000 }).toEqual([offer, { type: "profile-offer-ended" }]);
});
