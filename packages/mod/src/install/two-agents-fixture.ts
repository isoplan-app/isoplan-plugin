// A computer for the tests of Claude Code's and Codex's plugins side by side: a config folder for
// each, neither there until something makes it, and copies of the plugin each agent has installed.

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { runnerCode, runnerLockPath } from "../runner/start.js";
import { alive, takeLock } from "../wake/lock.js";
import type { readWakeRecord } from "../wake/wake.js";
import { codexSetUp } from "./agents-set-up.js";
import { startMachine, startMachineFor } from "./machine-start.js";
import { RUNNER_FILES, runnerScriptPath } from "./runner-copy.js";

// Processes that stand in for runners: they hold the runner's lock until they are ended. Those a test
// hasn't ended are ended through the child itself, never by number: Windows gives an ended one's number
// to a new process, which with other tests at work is likely one of theirs.
const runners: ChildProcess[] = [];
afterAll(() => {
  for (const runner of runners) runner.kill();
});
function standInRunner(): number {
  const runner = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore", windowsHide: true });
  runners.push(runner);
  return runner.pid!;
}

export function computer() {
  const root = tempRoot();
  const claudeDir = path.join(root, ".claude");
  const codexHome = path.join(root, ".codex");
  const paths = { claudeDir, settings: path.join(claudeDir, "settings.json"), plugins: path.join(claudeDir, "plugins"), managed: path.join(root, "managed") };
  const isoplan = path.join(claudeDir, "isoplan");
  const log: string[] = [];
  const spawned: string[][] = [];
  let runner = 0;

  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  // A copy of the plugin in `dir`, whose runner is `runner`, or names the agent and version when it isn't given.
  const copy = (dir: string, agent: string, version: string, runner = `// ${agent} ${version}`) => {
    for (const file of [...RUNNER_FILES, "dist/wake.js", "dist/data-layer.js"]) write(path.join(dir, file), file.endsWith(".json") ? "{}" : `${runner} ${file}`);
    write(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "isoplan", version }));
    return dir;
  };
  const claudeCopy = (version: string) => path.join(paths.plugins, "cache", "isoplan", "isoplan", version);
  const codexCopy = (version: string) => path.join(codexHome, "plugins", "cache", "isoplan", "isoplan", version);
  // Settles once the machine's part of a start is done; the runner it started takes its lock, as a real one does.
  const settled = async (start: ReturnType<typeof startMachine>) => {
    const said = await start.started;
    if (said === "started") await takeLock(runnerLockPath(claudeDir), (runner = standInRunner()), alive, false, Date.now(), { extra: { code: await runnerCode(runnerScriptPath(claudeDir)) } });
    return said;
  };
  const alone = { spawn: (args: string[]) => void spawned.push(args), log: (text: string) => void log.push(text) };

  return {
    root,
    claudeDir,
    codexHome,
    paths,
    isoplan,
    log,
    spawned,
    write,
    /** Whether the runner started last still runs. */
    isRunning: () => alive(runner),
    claude: {
      install(version: string, runner?: string) {
        copy(claudeCopy(version), "claude-code", version, runner);
        write(path.join(paths.plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "isoplan@isoplan": [{ scope: "user", installPath: claudeCopy(version), version }] } }));
      },
      /** `claude plugin uninstall`: only its record changes. */
      uninstall: () => write(path.join(paths.plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "other@other": [{ scope: "user" }] } })),
      root: claudeCopy,
      /** A session starts on that copy. */
      start: (version: string) => settled(startMachine({ place: paths, here: path.join(claudeCopy(version), "dist"), ...alone })),
    },
    codex: {
      /** `codex plugin add`, or an update: the version's folder takes the others' place. */
      install(version: string, runner?: string) {
        fs.rmSync(path.dirname(codexCopy(version)), { recursive: true, force: true });
        copy(codexCopy(version), "codex", version, runner);
      },
      /** `codex plugin remove`: the plugin's whole folder goes. */
      uninstall: () => fs.rmSync(path.dirname(codexCopy("0")), { recursive: true, force: true }),
      /** The plugin turned off, or on again, in Codex: only its config.toml changes. */
      turn: (to: "on" | "off") => write(path.join(codexHome, "config.toml"), `model = "gpt"\n\n[plugins."isoplan@isoplan"]\nenabled = ${to === "on"}\n`),
      setUp: () => codexSetUp(codexHome, codexCopy("0")),
      root: codexCopy,
      start: (version: string) => settled(startMachineFor({ agent: "codex", claudeDir, setUp: codexSetUp(codexHome, codexCopy(version)), root: codexCopy(version), ...alone })),
    },
    /** What the runner in place says it is. */
    inPlace: () => fs.readFileSync(runnerScriptPath(claudeDir), "utf8").replace(" dist/runner.js", ""),
    wake: () => JSON.parse(fs.readFileSync(path.join(isoplan, "wake.json"), "utf8")) as Awaited<ReturnType<typeof readWakeRecord>>,
    files: () => (fs.existsSync(isoplan) ? fs.readdirSync(isoplan).sort() : null),
  };
}
