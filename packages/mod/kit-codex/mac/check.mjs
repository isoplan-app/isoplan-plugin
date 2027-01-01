// The check itself, once check-this-mac.sh has the code in a folder of its own: installs, builds, runs the
// tests that say something about a Mac, and writes the result into that folder for it to put on the
// clipboard. Run by plain Node.js, since nothing is installed yet. All it starts gets the environment it
// has itself, which has nothing of the person's.
//
//   node check.mjs <folder> <the plugin's branch> <the app's branch>

import fs from "node:fs";
import path from "node:path";
import { inOneLine, resultText } from "./result.mjs";
import { runStep } from "./run-step.mjs";
import { brokeOff, testsRun } from "./tests-run.mjs";
import { thisMac } from "./this-mac.mjs";
import { TWO_AGENTS, twoAgents } from "./two-agents.mjs";
import { withoutNames } from "./without-names.mjs";

const [root, pluginBranch, appBranch] = process.argv.slice(2);
const at = (...names) => path.join(root, ...names);
const [plugin, mod] = [at("plugin"), at("plugin", "packages", "mod")];
const { CODEX_HERE: codex = "", CLAUDE_HERE: claude = "" } = process.env;
const began = Date.now();

/** The pnpm that a repo names, fetched into the check's folder. */
const pnpm = (folder) => ["npx", "--yes", JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")).packageManager.split("+")[0]];

// Tests commit in repos of their own, and some leave whose commits they are to git's settings.
fs.writeFileSync(at("home", ".gitconfig"), "[user]\n\tname = Sam\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n");

async function install() {
  const [npx, ...args] = pnpm(plugin);
  const installed = await runStep(npx, [...args, "install", "--frozen-lockfile"], { log: at("logs", "install.log"), cwd: plugin, minutes: 15 });
  if (!installed.ok) return brokeOff("Installing and building", "Installing", installed);
  const built = await runStep(npx, [...args, "--filter", "@isoplan/protocol", "--filter", "@isoplan/mod", "build"], { log: at("logs", "build.log"), cwd: plugin, minutes: 10 });
  return built.ok ? null : brokeOff("Installing and building", "Building", built);
}

async function vitest(what, config, minutes) {
  const report = at("logs", `${path.basename(path.dirname(config))}.json`);
  const files = path.basename(config) === "vitest.config.ts" ? fs.globSync("**/*.test.ts", { cwd: path.dirname(config) }).length : undefined;
  const step = await runStep("node", [path.join(plugin, "node_modules", "vitest", "vitest.mjs"), "run", "--config", config, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { log: report.replace(/json$/, "log"), cwd: mod, minutes, files });
  return testsRun(what, report, step);
}

/** The programs that a stand-in was run in place of, and how often: none should be. */
function askedFor() {
  if (!fs.existsSync(at("asked-for"))) return "None of the programs that got a stand-in was asked for: open, osascript, launchctl, security and the like.";
  const times = {};
  for (const name of fs.readFileSync(at("asked-for"), "utf8").trim().split("\n")) times[name] = (times[name] ?? 0) + 1;
  return `Asked for, and given a stand-in that does nothing: ${Object.entries(times).map(([name, n]) => `${name} ${n}x`).join(", ")}.`;
}

const runs = [];
console.log("2 of 5  Installing and building it");
const broke = await install();
if (broke) runs.push(broke);
else {
  console.log("3 of 5  Isoplan's own tests of what is different on a Mac");
  runs.push(await vitest("Isoplan's own tests", path.join(mod, "kit-codex", "mac", "unit-tests.config.ts"), 25));
  console.log("4 of 5  Isoplan in a real Codex. This one and the next are the long ones");
  runs.push(await vitest("Isoplan in a real Codex", path.join(mod, "kit-codex", "vitest.config.ts"), 120));
  console.log(`5 of 5  ${TWO_AGENTS}`);
  runs.push(await twoAgents({ root, claude, branch: appBranch, pnpm }));
}

const hide = withoutNames(fs.readFileSync(at("private-words"), "utf8"), root);
const facts = thisMac({ root, codex, claude, repos: [{ name: "isoplan-plugin", branch: pluginBranch, folder: plugin }, { name: "isoplan-app", branch: appBranch, folder: at("app") }] });
fs.writeFileSync(at("result"), resultText({ facts, runs, notes: [askedFor()], hide }));
console.log(`\nDone in ${Math.round((Date.now() - began) / 60_000)} minutes: ${inOneLine(runs)}.`);
