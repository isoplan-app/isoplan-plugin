import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../../data-layer/fixture.js";
import { agentStates, codexSetUp, otherAgents } from "../../install/agents-set-up.js";
import { computer } from "../../install/two-agents-fixture.js";
import { uninstallInBackground } from "../../install/uninstall.js";
import { uninstallIfGone } from "../../runner/uninstalled-plugins.js";
import { HOOK_ENTRIES } from "../hook-tool/hook-entries.js";
import { codexFilesPath, readCodexFiles, recordCodexFiles } from "./files-record.js";
import { ourPlaces } from "./hooks-text.js";
import { codexOwnParts, configPath, hooksPath, putOwnPartsIn, recordCodex, takeOutWhereGone, takeOutWhereOff } from "./own-parts.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const CONFIG = `# mine
model = "gpt-5.5"

[tui]
theme = "x"

[plugins."isoplan@isoplan"]
enabled = true
`;
const HOOKS = `{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "notify" }] }] } }\n`;
const FOOTER = 'status_line_provider = { server = "isoplan", tool = "footer" }';

// A computer whose Codex has the plugin and has run once; `config` and `hooks` are its files, null for none.
async function codexHere({ config = CONFIG, hooks = HOOKS, version = "0.180.0" }: { config?: string | null; hooks?: string | null; version?: string | null } = {}) {
  const c = computer();
  const home = c.codexHome;
  c.codex.install("0.31.0");
  if (config !== null) c.write(configPath(home), config);
  if (hooks !== null) c.write(hooksPath(home), hooks);
  await recordCodex(c.claudeDir, c.codex.setUp(), version);
  const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
  return {
    ...c,
    home,
    config: () => read(configPath(home)),
    hooks: () => read(hooksPath(home)),
    beside: () => fs.readdirSync(home).filter((name) => name !== "plugins").sort(),
    putIn: (lookAgainMs = 0) => putOwnPartsIn(c.claudeDir, c.codex.setUp(), { lookAgainMs }),
    takeOut: () => codexOwnParts(c.claudeDir)(c.codex.setUp()),
  };
}

test("hooks and footer go in once, beside a copy of each file as it was, and come out again whole", async () => {
  const c = await codexHere();
  const put = await c.putIn();
  expect(put).toEqual({ changes: [`put Isoplan's hooks in ${hooksPath(c.home)}`, `put Isoplan's footer in ${configPath(c.home)}`], problems: [], hasHooks: true, isNew: true });
  expect(c.config()).toBe(CONFIG.replace('theme = "x"\n', `theme = "x"\n${FOOTER}\n`));
  expect(ourPlaces(c.hooks()!)).toHaveLength(Object.keys(HOOK_ENTRIES).length);
  expect(fs.readFileSync(`${hooksPath(c.home)}.before-isoplan`, "utf8")).toBe(HOOKS);
  expect(fs.readFileSync(`${configPath(c.home)}.before-isoplan`, "utf8")).toBe(CONFIG);

  const times = () => [hooksPath, configPath].map((of) => fs.statSync(of(c.home)).mtimeMs);
  const before = times();
  expect(await c.putIn()).toEqual({ changes: [], problems: [], hasHooks: true, isNew: false });
  expect(times()).toEqual(before);

  expect(await c.takeOut()).toEqual([`took Isoplan's hooks out of ${hooksPath(c.home)}`, `took Isoplan's footer out of ${configPath(c.home)}`]);
  expect([c.hooks(), c.config()]).toEqual([HOOKS, CONFIG]);
  expect(c.beside()).toEqual(["config.toml", "hooks.json"]);
  expect(fs.existsSync(codexFilesPath(c.claudeDir))).toBe(false);
  expect(await c.takeOut()).toEqual([]);
});

test("what Isoplan made itself goes whole: hooks.json, and [tui]", async () => {
  const config = '[plugins."isoplan@isoplan"]\nenabled = true\n';
  const c = await codexHere({ config, hooks: null });
  await c.putIn();
  expect(c.config()).toBe(`${config}\n[tui]\n${FOOTER}\n`);
  await c.takeOut();
  expect([c.hooks(), c.config()]).toEqual([null, config]);
  // An empty one that was there stays.
  const own = await codexHere({ hooks: '{ "hooks": {} }' });
  await own.putIn();
  await own.takeOut();
  expect(own.hooks()).toBe('{ "hooks": {} }');
});

test.each([
  ['status_line_provider = "default"', "Codex's own, chosen in /statusline"],
  ['status_line_provider = { server = "mine", tool = "bar" }', "another MCP server's"],
])("a footer the person chose stays: %s, %s", async (line) => {
  const config = CONFIG.replace('theme = "x"', line);
  const c = await codexHere({ config });
  await c.putIn();
  expect(c.config()).toBe(config);
  await c.takeOut();
  expect(c.config()).toBe(config);
});

test("a footer that the person changed or took out isn't put back, also through an update, until they install it anew", async () => {
  for (const [to, isolated] of [['status_line_provider = "default"', false], ["", true]] as const) {
    const c = await codexHere();
    await c.putIn();
    const chosen = c.config()!.replace(FOOTER, to);
    c.write(configPath(c.home), chosen);
    c.codex.install("0.32.0");
    await recordCodex(c.claudeDir, c.codex.setUp(), "0.181.0");
    expect((await c.putIn()).changes).toEqual([]);
    expect(c.config()).toBe(chosen);
    // Turned off and on again it is still their choice.
    c.write(configPath(c.home), chosen.replace("enabled = true", "enabled = false"));
    expect(await takeOutWhereOff(c.claudeDir)).toEqual([`took Isoplan's hooks out of ${hooksPath(c.home)}`]);
    c.write(configPath(c.home), chosen);
    expect((await c.putIn()).changes).toEqual([`put Isoplan's hooks in ${hooksPath(c.home)}`]);
    expect(c.config()).toBe(chosen);
    // Uninstalled and installed again: only a choice that is still in the file counts.
    await c.takeOut();
    await recordCodex(c.claudeDir, c.codex.setUp(), "0.181.0");
    await c.putIn();
    expect(c.config()!.includes(FOOTER)).toBe(isolated);
  }
}, 60000);

test("turned off in Codex, both come out, and go in at the same places as it is turned on", async () => {
  const c = await codexHere();
  await c.putIn();
  // Another tool puts its own after Isoplan's.
  const hooks = JSON.parse(c.hooks()!) as { hooks: Record<string, unknown[]> };
  hooks.hooks.Stop!.push({ hooks: [{ type: "command", command: "later" }] });
  c.write(hooksPath(c.home), JSON.stringify(hooks, null, 2));
  const [on, config] = [c.hooks()!, c.config()!];
  expect(await takeOutWhereOff(c.claudeDir)).toEqual([]);
  c.write(configPath(c.home), config.replace("enabled = true", "enabled = false"));
  expect((await c.putIn()).hasHooks).toBe(false);
  expect(await takeOutWhereOff(c.claudeDir)).toHaveLength(2);
  expect(ourPlaces(c.hooks()!)).toEqual([]);
  expect(c.config()).toBe(CONFIG.replace("enabled = true", "enabled = false"));
  expect(await takeOutWhereOff(c.claudeDir)).toEqual([]);
  c.write(configPath(c.home), CONFIG);
  await c.putIn();
  expect([JSON.parse(c.hooks()!), c.config()]).toEqual([JSON.parse(on), config]);
});

test("a footer that Codex writes over as it opens, from what it had read before, goes in again", async () => {
  const c = await codexHere();
  const putting = c.putIn(300);
  while (!c.config()!.includes(FOOTER)) await new Promise((r) => setTimeout(r, 5));
  const codexs = CONFIG.replace('theme = "x"', 'theme = "y"');
  c.write(configPath(c.home), codexs);
  expect((await putting).changes).toHaveLength(3);
  expect(c.config()).toBe(codexs.replace('theme = "y"\n', `theme = "y"\n${FOOTER}\n`));
});

test.each(["0.177.4", "0.99.0", null])("a Codex that is too old, %s, gets neither", async (version) => {
  const c = await codexHere({ version });
  expect(await c.putIn()).toEqual({ changes: [], problems: [], hasHooks: false, isNew: false });
  expect([c.hooks(), c.config()]).toEqual([HOOKS, CONFIG]);
  expect(c.beside()).toEqual(["config.toml", "hooks.json"]);
});

test("a file that can't be added to is left as it is, the other gets its part, and the person is told which", async () => {
  const c = await codexHere({ hooks: '{ "hooks": {} } // mine' });
  const put = await c.putIn();
  expect(put.hasHooks).toBe(false);
  expect(put.problems).toHaveLength(1);
  expect(put.problems[0]).toContain(hooksPath(c.home));
  expect(put.problems[0]).toContain("close Codex and open it again");
  expect(c.hooks()).toBe('{ "hooks": {} } // mine');
  expect(c.config()).toContain(FOOTER);
  // It has nothing of Isoplan's in it, so it doesn't keep an uninstall from ending.
  await c.takeOut();
  expect(c.config()).toBe(CONFIG);

  const broken = await codexHere({ config: "[tui\n" });
  expect((await broken.putIn()).problems[0]).toContain(configPath(broken.home));
  expect(broken.config()).toBe("[tui\n");
  expect(ourPlaces(broken.hooks()!)).not.toEqual([]);
});

test("hooks.json with Isoplan's in it that was broken since holds the uninstall up, with nothing else of Isoplan's gone", async () => {
  const c = await codexHere();
  await c.codex.start("0.31.0");
  await c.putIn();
  c.write(hooksPath(c.home), c.hooks()!.replace("{", "{,"));
  const files = c.files();
  c.codex.uninstall();
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 }, ownParts: { codex: codexOwnParts(c.claudeDir) } });
  expect(c.files()).toEqual([...files!, "uninstall.json", "uninstall.log"].sort());
  expect(fs.readFileSync(path.join(c.isoplan, "uninstall.log"), "utf8")).toContain(`couldn't take Isoplan's hooks out of ${hooksPath(c.home)}`);
});

test.each<[string, string | Buffer]>([
  ["with a comment that names Isoplan", '{ "hooks": {} } // not isoplan'],
  ["in the computer's own characters", Buffer.from('{ "hooks": { "Stop": [] }, "description": "\u00e9 isoplan" }', "latin1")],
  ["in UTF-16", Buffer.from('\ufeff{ "hooks": {} }', "utf16le")],
])("a hooks.json that nobody can read %s, and that has none of Isoplan's hooks, doesn't keep the footer in", async (_which, hooks) => {
  const c = await codexHere({ hooks: null });
  fs.writeFileSync(hooksPath(c.home), hooks);
  expect((await c.putIn()).problems).toHaveLength(1);
  expect(c.config()).toContain(FOOTER);
  expect(await c.takeOut()).toEqual([`took Isoplan's footer out of ${configPath(c.home)}`]);
  expect(c.config()).toBe(CONFIG);
  expect(fs.readFileSync(hooksPath(c.home))).toEqual(Buffer.from(hooks as never));
  expect(await readCodexFiles(c.claudeDir)).toEqual({});
});

test("one with Isoplan's hooks in it says so, and only it stays: the footer goes, and comes back with the plugin", async () => {
  const c = await codexHere();
  await c.putIn();
  const hooks = c.hooks()!;
  fs.writeFileSync(hooksPath(c.home), Buffer.from(`\ufeff${hooks}`, "utf16le"));
  await expect(c.takeOut()).rejects.toThrow(`couldn't take Isoplan's hooks out of ${hooksPath(c.home)}: it isn't written in UTF-8`);
  expect(c.config()).toBe(CONFIG);
  expect(Object.keys(await readCodexFiles(c.claudeDir))).toEqual([c.home]);
  // Its person puts it right, and has the plugin still.
  c.write(hooksPath(c.home), hooks);
  expect((await c.putIn()).changes).toEqual([`put Isoplan's footer in ${configPath(c.home)}`]);
  expect(await c.takeOut()).toHaveLength(2);
});

test("codex plugin remove in one CODEX_HOME takes Isoplan out of its files alone, and out of the computer once no other has it; a reinstall is as the first time", async () => {
  const c = await codexHere();
  await c.codex.start("0.31.0");
  await c.putIn();
  const first = [c.hooks(), c.config()];
  c.write(path.join(c.isoplan, "pairing.json"), "{}");
  const uninstall = () => uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 }, ownParts: { codex: codexOwnParts(c.claudeDir) } });
  // A second CODEX_HOME, whose plugin goes too, and a third that still has it.
  const homes = ["second", "third"].map((name) => path.join(c.root, name));
  for (const home of homes) {
    const setUp = { home, plugin: path.join(home, "plugins", "cache", "isoplan", "isoplan") };
    fs.mkdirSync(setUp.plugin, { recursive: true });
    await recordCodex(c.claudeDir, setUp, "0.180.0");
    await putOwnPartsIn(c.claudeDir, setUp, { lookAgainMs: 0 });
  }
  fs.rmSync(path.join(homes[0]!, "plugins"), { recursive: true });
  c.codex.uninstall();
  const shared = c.files();
  // Whoever looks for uninstalled plugins finds Codex to have it still.
  expect((await agentStates(c.paths)).codex).toBe("enabled");
  await uninstall();
  expect(c.files()).toEqual(shared);
  expect(await takeOutWhereGone(c.claudeDir, 0)).toHaveLength(4);
  expect([c.hooks(), c.config()]).toEqual([HOOKS, CONFIG]);
  expect(fs.existsSync(hooksPath(homes[0]!))).toBe(false);
  expect(ourPlaces(fs.readFileSync(hooksPath(homes[1]!), "utf8"))).not.toEqual([]);
  expect(Object.keys(await readCodexFiles(c.claudeDir))).toEqual([homes[1]]);
  expect((await otherAgents(c.claudeDir)).codex?.home).toBe(homes[1]);
  expect(c.files()).toEqual(shared);
  expect(await takeOutWhereGone(c.claudeDir, 0)).toEqual([]);

  fs.rmSync(path.join(homes[1]!, "plugins"), { recursive: true });
  // With none left it is the uninstall's.
  expect(await takeOutWhereGone(c.claudeDir, 0)).toEqual([]);
  await uninstall();
  expect(fs.existsSync(hooksPath(homes[1]!))).toBe(false);
  expect(c.files()).toBeNull();

  c.codex.install("0.31.0");
  await recordCodex(c.claudeDir, c.codex.setUp(), "0.180.0");
  await c.putIn();
  expect([c.hooks(), c.config()]).toEqual(first);
}, 60000);

test("the only CODEX_HOME renamed with its project loses nothing, and is known by its new place as Codex opens there", async () => {
  const c = await codexHere();
  await c.codex.start("0.31.0");
  await c.putIn();
  c.write(path.join(c.isoplan, "pairing.json"), "{}");
  const files = c.files();
  const now = path.join(c.root, "shop-web");
  fs.renameSync(c.home, now);
  let started = 0;
  expect(await uninstallIfGone(c.paths, () => started++)).toBe(false);
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 }, ownParts: { codex: codexOwnParts(c.claudeDir) } });
  expect([started, c.files()]).toEqual([0, files]);
  // Nor does connecting an office, with no Codex open, make the old one anew: that would be one without the plugin.
  expect(await putOwnPartsIn(c.claudeDir, c.codex.setUp(), { lookAgainMs: 0 })).toEqual({ changes: [], problems: [], hasHooks: false, isNew: false });
  expect(fs.existsSync(c.home)).toBe(false);

  const setUp = codexSetUp(now, path.join(now, "plugins", "cache", "isoplan", "isoplan", "0.31.0"));
  await recordCodex(c.claudeDir, setUp, "0.180.0");
  expect((await putOwnPartsIn(c.claudeDir, setUp, { lookAgainMs: 0 })).changes).toEqual([]);
  await takeOutWhereGone(c.claudeDir, 0);
  expect(Object.keys(await readCodexFiles(c.claudeDir))).toEqual([now]);
  expect((await otherAgents(c.claudeDir)).codex).toEqual(setUp);
  // Its project deleted, it keeps nothing here once another folder's Codex is known to have no plugin any more.
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  await recordCodex(c.claudeDir, c.codex.setUp(), "0.180.0");
  fs.rmSync(now, { recursive: true });
  c.codex.uninstall();
  expect(await uninstallIfGone(c.paths, () => started++)).toBe(true);
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 }, ownParts: { codex: codexOwnParts(c.claudeDir) } });
  expect(c.files()).toBeNull();
}, 60000);

test("a CODEX_HOME that was moved to another drive is recorded so as Codex opens", async () => {
  const c = await codexHere();
  const known = async () => (await readCodexFiles(c.claudeDir))[c.home]!;
  expect((await known()).otherDrive).toBeUndefined();
  await recordCodexFiles(c.claudeDir, c.home, { ...(await known()), isFooterSettled: true, otherDrive: true });
  // And back again.
  await recordCodex(c.claudeDir, c.codex.setUp(), "0.180.0");
  expect(await known()).toEqual({ plugin: c.codex.setUp().plugin, codex: "0.180.0", isFooterSettled: true });
});

test("a copy left by an install that was stopped as it kept the file from before Isoplan goes with Isoplan's part, however new", async () => {
  const c = await codexHere();
  await c.putIn();
  fs.writeFileSync(`${configPath(c.home)}.before-isoplan.isoplan-4242`, CONFIG);
  await c.takeOut();
  expect(c.beside()).toEqual(["config.toml", "hooks.json"]);
});

test("several sessions starting at once put one of each in", async () => {
  const c = await codexHere();
  const bundle = path.join(tempRoot(), "put-in.mjs");
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/codex/install/own-parts.ts"), output: { file: bundle, format: "esm", codeSplitting: false } });
  const script = `import { putOwnPartsIn } from ${JSON.stringify(new URL(`file:///${bundle.replaceAll("\\", "/").replace(/^\//, "")}`).href)};
    const put = await putOwnPartsIn(...JSON.parse(process.argv[1]));
    process.stdout.write(JSON.stringify(put));`;
  const said = await Promise.all(
    Array.from(
      { length: 6 },
      () =>
        new Promise<string>((resolve) => {
          const child = spawn(process.execPath, ["--input-type=module", "-e", script, JSON.stringify([c.claudeDir, c.codex.setUp()])], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
          let text = "";
          child.stdout.on("data", (piece) => (text += String(piece)));
          child.on("close", () => resolve(text));
        }),
    ),
  );
  const puts = said.map((text) => JSON.parse(text) as Awaited<ReturnType<typeof putOwnPartsIn>>);
  expect(puts.every((put) => put.hasHooks && !put.problems.length)).toBe(true);
  expect(puts.filter((put) => put.isNew)).toHaveLength(1);
  expect(puts.flatMap((put) => put.changes)).toHaveLength(2);
  expect(ourPlaces(c.hooks()!)).toHaveLength(Object.keys(HOOK_ENTRIES).length);
  expect(c.config()!.split("status_line_provider")).toHaveLength(2);
  expect(c.beside()).toEqual(["config.toml", "config.toml.before-isoplan", "hooks.json", "hooks.json.before-isoplan"]);
}, 60000);
