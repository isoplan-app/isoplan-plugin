import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { beforeAll, expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { readPairing, type Post } from "../data-layer/pairing.js";
import { computer } from "../install/two-agents-fixture.js";
import { connect, dialogText } from "./connect.js";
import { notConnectedSentence, notConnectedStatus, START_URL } from "./not-connected.js";
import { resultSentence, statusSentence } from "./status.js";
import { connectWords } from "./words.js";

const SAM = { name: "Sam", email: "sam@team.com" };
const SERVER = "wss://office.team.com/data-layer";
const codex = connectWords(["codex"]);
const both = connectWords(["claude-code", "codex"]);
const TRUST = 'For Codex to report, first close Codex, open it again and choose "Trust all and continue".';

test("with no agent known, the words are Claude Code's", () => {
  expect(connectWords([])).toEqual(connectWords(["claude-code"]));
});

test("where only Codex has the plugin, nothing said while connecting names Claude Code or its commands", () => {
  const office = { label: "team", server: SERVER, connected: false };
  const said = [
    ...Object.values(codex),
    dialogText("office.team.com", { person: "Sam", email: SAM.email }, true, codex),
    notConnectedStatus(codex),
    notConnectedSentence(codex),
    ...([null, { kind: "connected", email: null }, { kind: "cancelled" }, { kind: "gone" }, { kind: "died" }] as const).map((result) => resultSentence(result, "office.team.com", codex)),
    ...[[], [office], [office, { ...office, connected: true }]].map((offices) => statusSentence(offices, codex)),
  ];
  expect(said.filter((text) => /Claude|\/isoplan:/.test(text))).toEqual([]);
  expect(resultSentence({ kind: "connected", email: null }, "office.team.com", codex)).toBe(`Connected to office.team.com. New Codex sessions on this computer in its repos report to it from now on. ${TRUST}`);
  expect(resultSentence(null, "office.team.com", codex)).toContain("then type $isoplan:connect to check.");
});

test("where both have it, each is named, with its own button and command", () => {
  expect(dialogText("office.team.com", { person: "Sam", email: SAM.email }, false, both)).toContain("Only connect if you just pressed Connect Claude Code or Connect Codex there.");
  expect(resultSentence(null, "office.team.com", both)).toContain("then type /isoplan:connect in Claude Code or $isoplan:connect in Codex to check.");
  expect(notConnectedSentence(both)).toBe(`This computer isn't connected to an Isoplan office yet. Start one at ${START_URL}, or open your team's office in the browser and press Connect Claude Code or Connect Codex.`);
});

test("with a second office, an agent whose hooks run already has nothing left to be done", () => {
  const connected = (agents: Parameters<typeof connectWords>[0]) => resultSentence({ kind: "connected", email: null }, "office.team.com", connectWords(agents, ["codex"]));
  expect(connected(["codex"])).toBe("Connected to office.team.com. New Codex sessions on this computer in its repos report to it from now on.");
  expect(connected(["claude-code", "codex"])).toBe("Connected to office.team.com. New Claude Code and Codex sessions on this computer in its repos report to it from now on.");
  expect({ ...both, stillToDo: "" }).toEqual(connectWords(["claude-code", "codex"], ["codex"]));
});

test("connecting works where ~/.claude has never been made, and says it for the agents that are there", async () => {
  for (const [words, report, wasnt] of [
    [codex, `Codex reports to it from your next prompt. ${TRUST}`, "Codex wasn't connected"],
    [both, `Claude Code and Codex report to it from your next prompt. ${TRUST}`, "Claude Code and Codex weren't connected"],
  ] as const) {
    const claudeDir = path.join(tempRoot(), ".claude");
    const told: string[] = [];
    const titles = new Set<string>();
    const accounts: unknown[] = [];
    let isRefusing = false;
    const post: Post = async (url, body) => {
      if (url.endsWith("/peek")) return { status: 200, body: { person: SAM } };
      accounts.push((body as { account: unknown }).account);
      return isRefusing ? { status: 410, body: {} } : { status: 200, body: { credential: "cred" + ".s3cret" } };
    };
    const run = () =>
      connect(`isoplan://connect?${new URLSearchParams({ office: "https://office.team.com", code: "c".repeat(43), name: "Team" })}`, {
        claudeDir,
        defaultsPath: path.join(modDir, "config.json"),
        account: async (person) => ({ id: "git:unknown", name: person }),
        machine: "desk",
        ask: async (title) => (titles.add(title), true),
        tell: async (title, text) => (titles.add(title), void told.push(text)),
        restart: async () => [],
        log: () => {},
        words,
        post,
      });
    expect(await run()).toBe(true);
    expect(accounts).toEqual([{ id: "git:unknown", name: "Sam" }]);
    expect((await readPairing(path.join(claudeDir, "isoplan", "pairing.json"))).offices).toHaveProperty([SERVER, "git:unknown"]);
    expect(fs.readdirSync(claudeDir)).toEqual(["isoplan"]);
    isRefusing = true;
    expect(await run()).toBe(false);
    expect(told).toEqual([`Connected to office.team.com as Sam. ${report}`, `${wasnt} to office.team.com: the office answered 410. Nothing was changed.`]);
    expect([...titles]).toEqual([words.title, "Isoplan"]);
  }
});

// The handler's own script, in a dist/ with the defaults it reads one folder up, as in the plugin.
let bundle = "";
beforeAll(async () => {
  bundle = path.join(tempRoot(), "dist", "connect.mjs");
  fs.copyFileSync(path.join(modDir, "config.json"), path.join(path.dirname(bundle), "..", "config.json"));
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/connect/main.ts"), output: { file: bundle, format: "esm", codeSplitting: false } });
}, 60000);

test("the script answers for the agents set up, with no config folder, no Claude account and no git name", async () => {
  const c = computer();
  const status = () => {
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: c.claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1", GIT_CONFIG_GLOBAL: path.join(c.root, "none"), GIT_CONFIG_NOSYSTEM: "1" };
    for (const name of ["CLAUDE_CODE_PLUGIN_CACHE_DIR", "ISOPLAN_CONNECT_URL", "ISOPLAN_CONNECT_RUN"]) delete env[name];
    const { status: code, stdout, stderr } = spawnSync(process.execPath, [bundle, "--status"], { env, encoding: "utf8", windowsHide: true, timeout: 20000 });
    expect([code, stderr]).toEqual([0, ""]);
    return stdout.trim();
  };
  expect(status()).toBe(notConnectedSentence(connectWords(["claude-code"])));
  expect(fs.existsSync(c.claudeDir)).toBe(false);
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  expect(status()).toBe(notConnectedSentence(codex));
  // Off, it is still the one that is here to connect: Claude Code has no Isoplan.
  c.codex.turn("off");
  expect(status()).toBe(notConnectedSentence(codex));
  c.codex.turn("on");
  c.claude.install("0.31.0");
  await c.claude.start("0.31.0");
  expect(status()).toBe(notConnectedSentence(both));
  c.codex.turn("off");
  expect(status()).toBe(notConnectedSentence(connectWords(["claude-code"])));
});
