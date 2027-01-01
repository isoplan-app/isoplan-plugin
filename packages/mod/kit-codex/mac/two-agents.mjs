// The app's own test of a real Codex beside a real Claude Code, in one office (its packages/e2e, pnpm
// test:agents), with the plugin of this clone. It needs the app's repo, which is private, and the Claude
// Code of this Mac, which that test gives a home and a settings folder of its own. In that home it looks
// for its sign-in in the Keychain, as it always does, and there is none.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasSameProtocol, linkProtocol } from "./link-protocol.mjs";
import { runStep } from "./run-step.mjs";
import { brokeOff, notRun, testsRun } from "./tests-run.mjs";

export const TWO_AGENTS = "Codex and Claude Code together";

/**
 * How many of its files run at a time. It runs them one by one, which took 73 minutes on Windows; two at a time
 * took 38. Each has two coding agents, an office and at times a browser, so it needs about twice the room of a file
 * that has Codex alone (../at-a-time.ts).
 */
const atATime = () => Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 4), Math.floor(os.totalmem() / (6 * 2 ** 30))));

/**
 * As it opens, Claude Code makes itself the program for claude-cli:// links, with an app in its home folder
 * (seen on Linux with 2.1.358). Here that would take the links from the person's own and be gone a minute
 * later, so this one is told not to.
 */
function claudeCode(root, claude) {
  const file = path.join(root, "bin", "claude-code-without-links");
  const settings = JSON.stringify({ disableDeepLinkRegistration: "disable" });
  fs.writeFileSync(file, `#!/bin/sh\ncase "$1" in\n  plugin | --version) exec "${claude}" "$@" ;;\n  *) exec "${claude}" --settings '${settings}' "$@" ;;\nesac\n`, { mode: 0o755 });
  return file;
}

/** @param {{ root: string, claude: string, branch: string, pnpm: (folder: string) => string[] }} o */
export async function twoAgents({ root, claude, branch, pnpm }) {
  const [app, plugin, logs] = [path.join(root, "app"), path.join(root, "plugin"), path.join(root, "logs")];
  if (!fs.existsSync(app)) {
    const git = fs.readFileSync(path.join(root, "app.log"), "utf8");
    return notRun(TWO_AGENTS, /Remote branch .* not found/.test(git) ? `isoplan-app/isoplan-app has no branch ${branch}.` : "It needs isoplan-app/isoplan-app, which is private, and neither gh nor ssh may read that here.");
  }
  const { scripts } = JSON.parse(fs.readFileSync(path.join(app, "packages", "e2e", "package.json"), "utf8"));
  if (!scripts["test:agents"]) return notRun(TWO_AGENTS, `The branch ${branch} of isoplan-app/isoplan-app doesn't have that test.`);
  if (!claude) return notRun(TWO_AGENTS, "Claude Code isn't installed on this Mac.");

  const [npx, ...args] = pnpm(app);
  const step = (name, minutes, more, env) => runStep(npx, [...args, ...more], { log: path.join(logs, `app-${name}.log`), cwd: app, minutes, env });
  let done = await step("install", 10, ["install", "--frozen-lockfile"]);
  if (!done.ok) return brokeOff(TWO_AGENTS, "Installing the app", done);
  const protocol = path.join(plugin, "packages", "protocol");
  if (!hasSameProtocol(app, protocol)) {
    linkProtocol(app, protocol);
    done = await step("install-with-protocol", 10, ["install", "--no-frozen-lockfile"]);
    if (!done.ok) return brokeOff(TWO_AGENTS, "Installing the app with the plugin's protocol", done);
  }
  done = await step("build", 10, ["build"]);
  if (!done.ok) return brokeOff(TWO_AGENTS, "Building the app", done);
  // Chromium without a window, into the home folder the tests have here: some open the office's page. Without it those say so themselves.
  await step("browser", 10, ["--filter", "@isoplan/e2e", "exec", "playwright", "install", "--only-shell", "chromium"]);
  const report = path.join(logs, "agents.json");
  done = await step("agents", 120, ["--filter", "@isoplan/e2e", "run", "test:agents", "--fileParallelism", `--maxWorkers=${atATime()}`, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { ISOPLAN_PLUGIN: plugin, CLAUDE_BIN: claudeCode(root, claude) });
  return testsRun(TWO_AGENTS, report, done);
}
