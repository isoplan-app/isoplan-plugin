import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, session, tempRoot } from "../data-layer/fixture.js";
import { copiedAs, RUNNER_FILES, runnerAppDir } from "../install/install.js";
import { reply } from "./claude/fixture.js";
import { A_DAY, DAY, NEXT_DAY, oneReply, uuid } from "./codex/fixture.js";
import { localDay } from "./day.js";
import { countingStopped } from "../profile/counting.js";
import { keepAccount } from "../profile/account-file.js";
import { fakeAccounts } from "../profile/fake-accounts.js";
import { profileFiles } from "../profile/folder.js";
import { profilePost } from "../profile/post.js";
import { sendTotals } from "../profile/send.js";
import { countUsage } from "./count.js";
import { readHistory, readTotals } from "./files.js";
import { countHere, profileFolder } from "./main.js";

afterEach(() => void vi.unstubAllEnvs());

// A home of its own, for both agents: the Codex reader finds its folders from the environment.
function place(settings: Record<string, unknown> = {}) {
  const home = tempRoot();
  const claudeDir = path.join(home, ".claude");
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  vi.stubEnv("CODEX_HOME", path.join(home, ".codex"));
  const appDir = path.join(home, "app");
  fs.mkdirSync(appDir);
  fs.copyFileSync(path.join(modDir, "usage-model-names.json"), path.join(appDir, "usage-model-names.json"));
  fs.writeFileSync(path.join(appDir, "config.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(modDir, "config.json"), "utf8")), ...settings }));
  session(home, "s1", [reply("r1", new Date().toISOString())]);
  return { appDir, claudeDir, home, folder: profileFolder(claudeDir), log: () => {} };
}

test("it counts into the profile's own folder, with the shipped settings", async () => {
  const p = place({ countUsage: true });
  expect(await countHere(p)).toBe("counted");
  const totals = (await readTotals(p.folder, () => {}))!;
  expect(Object.values(totals.days).map((d) => d.agents["claude-code"]?.started)).toEqual([1]);
});

test("once the person deleted their profile it counts nothing, whether that was before the count or while it ran", async () => {
  const p = place();
  const { stopped, account } = profileFiles(p.folder);
  fs.mkdirSync(p.folder, { recursive: true });
  fs.writeFileSync(stopped, "{}");
  expect(await countHere(p)).toBe("stopped");
  expect(fs.readdirSync(p.folder)).toEqual(["stopped.json"]);

  // Connected as the count starts, and deleted by the time it would write.
  fs.writeFileSync(account, "{}");
  const names = { ...p, log: () => {} };
  const counting = countUsage({ folder: p.folder, readers: { codex: async () => (fs.rmSync(account), { completeFrom: null, readable: true, days: {}, state: null }) }, names: new Map() as never, log: names.log, stopped: () => countingStopped(p.folder) });
  expect(await counting).toBe("stopped");
  expect(fs.readdirSync(p.folder)).toEqual(["stopped.json"]);
});

test("Codex is counted by one config folder: the default one while its Isoplan is installed and counts, any other when it doesn't", async () => {
  const p = place();
  const day = localDay(new Date());
  const id = uuid(0, 1);
  const file = path.join(p.home, ".codex", "sessions", `rollout-${day}T12-00-00-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, oneReply(id, 0).map((l) => JSON.stringify(l) + "\n").join(""));
  const work = path.join(p.home, "work");
  fs.mkdirSync(path.join(work, "projects"), { recursive: true });
  const codexIn = async (claudeDir: string) => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
    const folder = profileFolder(claudeDir);
    expect(await countHere({ ...p, claudeDir, folder })).toBe("counted");
    return Object.values((await readTotals(folder, () => {}))!.days).reduce((n, d) => n + (d.agents.codex?.started ?? 0), 0);
  };
  expect(await codexIn(work)).toBe(1);
  const counter = path.join(runnerAppDir(p.claudeDir), copiedAs("dist/count-usage.js"));
  expect(RUNNER_FILES).toContain("dist/count-usage.js");
  fs.mkdirSync(path.dirname(counter), { recursive: true });
  fs.writeFileSync(counter, "");
  expect([await codexIn(p.claudeDir), await codexIn(work)]).toEqual([1, 0]);
  // What it had counted and may have sent is to be taken back.
  expect((await readHistory(profileFolder(work), () => {})).agents.codex!.emptied).toEqual([DAY]);
  fs.copyFileSync(path.join(p.appDir, "config.json"), path.join(path.dirname(path.dirname(counter)), "config.json"));
  expect(await codexIn(work)).toBe(0);
  // Turned off there; then its profile was deleted.
  const [own, { stopped }] = [path.join(p.claudeDir, "isoplan", "config.json"), profileFiles(p.folder)];
  for (const [file, text] of [[own, '{"countUsage":false}'], [stopped, "{}"]] as const) {
    fs.writeFileSync(file, text);
    expect(await codexIn(work), path.basename(file)).toBe(1);
    fs.rmSync(file);
    expect(await codexIn(work)).toBe(0);
  }
  fs.rmSync(counter);
  expect(await codexIn(work)).toBe(1);
  expect((await readHistory(profileFolder(work), () => {})).agents.codex).not.toHaveProperty("emptied");
});

test("once the Isoplan in the default config folder stops counting, another folder's leaves out the Codex days that one sent, and no others", async () => {
  const p = place();
  const other = { ...p, claudeDir: path.join(p.home, "work") };
  other.folder = profileFolder(other.claudeDir);
  fs.mkdirSync(path.join(other.claudeDir, "projects"), { recursive: true });
  const worksOn = (day: string, minutes: number) => {
    const file = path.join(p.home, ".codex", "sessions", `rollout-${day}T12-00-00-${uuid(minutes)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, oneReply(uuid(minutes), minutes).map((l) => JSON.stringify(l) + "\n").join(""));
  };
  const counter = path.join(runnerAppDir(p.claudeDir), copiedAs("dist/count-usage.js"));
  fs.mkdirSync(path.dirname(counter), { recursive: true });
  fs.writeFileSync(counter, "");
  fs.copyFileSync(path.join(p.appDir, "config.json"), path.join(path.dirname(path.dirname(counter)), "config.json"));
  const accounts = await fakeAccounts();
  for (const [folder, id] of [[p.folder, "a"], [other.folder, "b"]] as const) {
    const { body } = await profilePost()(accounts.origin, "connect", { v: 1, code: accounts.code(), computer: { id: id.repeat(22), name: id } });
    await keepAccount(folder, { key: String(body.key), email: "ana@example.com", origin: accounts.origin });
  }
  const pass = async (at: typeof p) => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", at.claudeDir);
    expect(await countHere(at)).toBe("counted");
    expect(await sendTotals({ folder: at.folder, origin: async () => accounts.origin, hasOffice: async () => false, log: () => {} })).toMatchObject({ state: "sent" });
  };
  /** The Codex sessions each computer has at accounts, by day. */
  const codexAt = (id: string) => Object.fromEntries([...(accounts.days.get(id.repeat(22)) ?? [])].flatMap(([day, d]) => (d.agents.codex?.started ? [[day, d.agents.codex.started]] : [])));

  worksOn(DAY, 0);
  await pass(p);
  await pass(other);
  expect([codexAt("a"), codexAt("b")]).toEqual([{ [DAY]: 1 }, {}]);

  // Turned off there: the work since is the other's, also once Isoplan is uninstalled there.
  const own = path.join(p.claudeDir, "isoplan", "config.json");
  fs.writeFileSync(own, '{"countUsage":false}');
  worksOn(NEXT_DAY, A_DAY);
  await pass(other);
  expect([codexAt("a"), codexAt("b")]).toEqual([{ [DAY]: 1 }, { [NEXT_DAY]: 1 }]);
  fs.rmSync(own);
  fs.rmSync(counter);
  await pass(other);
  expect(codexAt("b")).toEqual({ [NEXT_DAY]: 1 });

  // It counts again there: the other takes its days back.
  fs.writeFileSync(counter, "");
  await pass(p);
  await pass(other);
  expect([codexAt("a"), codexAt("b")]).toEqual([{ [DAY]: 1, [NEXT_DAY]: 1 }, {}]);

  // Stopped, with files that can't say what it sent: every day it sent, or every day there is, may be Codex's.
  fs.rmSync(counter);
  const { sent, history, stopped, account } = profileFiles(p.folder);
  worksOn("2026-12-12", 2 * A_DAY);
  fs.writeFileSync(history, "damaged");
  await pass(other);
  expect(codexAt("b")).toEqual({ "2026-12-12": 1 });
  fs.writeFileSync(sent, "damaged");
  await pass(other);
  expect(codexAt("b")).toEqual({});

  // Its profile was deleted, and all it had sent with it.
  fs.rmSync(account);
  fs.writeFileSync(stopped, "{}");
  await pass(other);
  expect(codexAt("b")).toEqual({ [DAY]: 1, [NEXT_DAY]: 1, "2026-12-12": 1 });
  expect(accounts.refusals).toEqual([]);
});

test("with countUsage off in the person's config.json it reads and writes nothing", async () => {
  const p = place({ countUsage: true });
  fs.mkdirSync(path.join(p.claudeDir, "isoplan"), { recursive: true });
  fs.writeFileSync(path.join(p.claudeDir, "isoplan", "config.json"), JSON.stringify({ countUsage: false }));
  expect(await countHere(p)).toBe("off");
  expect(fs.existsSync(p.folder)).toBe(false);
});
