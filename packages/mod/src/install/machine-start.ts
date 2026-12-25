// The machine's part of a plugin's start, whichever agent it runs in: put this version's files in
// place, start the runner on them, and then, in the background, install the desktop app this version
// names, which takes over from the node runner once it is in place (app.ts).
//
// Claude Code's plugin does it as each session's hooks module starts its end of the pipe
// (src/pipe/main.ts), with installWake, which adds the wake hooks (startMachine). An agent of another
// kind does it from its own plugin (startMachineFor), with the computer's part alone
// (installMachinePart), what goes in that agent's own files being its installer's; from inside Codex,
// whose end takes all it started with it, `spawn` and `open` are start-outside-caller.ts's.

import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { findClaude } from "../runner/claude-binary.js";
import { startRunner, type StartOptions, type Started } from "../runner/start.js";
import { readWakeRecord } from "../wake/wake.js";
import { setUpState, type AgentSetUp, type OtherAgent } from "./agents-set-up.js";
import { installApp, type InstallApp } from "./app.js";
import { installWake } from "./install.js";
import type { LoginItemPlace } from "./login-item.js";
import { installMachinePart, type LinkHandlerPlace } from "./machine-part.js";
import { isNewerInPlace, pluginCopy, type PluginCopy } from "./runner-copy.js";
import { pluginState, type Place } from "./state.js";

/** Starts `node <args>` detached and hidden, without waiting for it. */
export const spawnHidden: StartOptions["spawn"] = (args, dir, env) => spawn(process.execPath, args, { cwd: dir, env, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();

/**
 * Where this machine finds the claude binary, and keeps the isoplan:// link handler and the login item (src/install).
 * With $ISOPLAN_NO_OS_REGISTRATION set, as a test that runs a bundle sets it, neither is named, so the
 * install registers nothing with the operating system: no registry key, LaunchAgent or desktop entry
 * of the person running the tests is touched.
 */
export const systemPlaces = () => ({
  findClaude: () => findClaude(process.env, process.platform, os.homedir()),
  ...(process.env.ISOPLAN_NO_OS_REGISTRATION
    ? {}
    : {
        linkHandler: { platform: process.platform, home: os.homedir(), dataHome: process.env.XDG_DATA_HOME, node: process.execPath },
        loginItem: { platform: process.platform, home: os.homedir(), configHome: process.env.XDG_CONFIG_HOME, uid: process.getuid?.(), node: process.execPath },
      }),
});

/** This computer, for the desktop app. */
export const appComputer = (): Omit<InstallApp, "claudeDir" | "from"> => ({ platform: process.platform, arch: process.arch, home: os.homedir(), env: process.env });

/** What a start needs of the computer, whichever agent it runs in. */
interface OnThisComputer {
  spawn: StartOptions["spawn"];
  /** Opens the desktop app; as the caller's own child without it. */
  open?: StartOptions["open"];
  log: (text: string) => void;
  linkHandler?: LinkHandlerPlace;
  loginItem?: LoginItemPlace;
  /** This computer, for the desktop app (app.ts); without it the app isn't installed. */
  app?: Omit<InstallApp, "claudeDir" | "from">;
}

export interface MachineStart extends OnThisComputer {
  place: Place;
  /** The dist/ folder this data layer runs from. */
  here: string;
  findClaude?: () => Promise<string | null>;
}

/** Each step, settled when it is done, whether or not it worked: `started` says what startRunner did, null when the runner isn't to run. */
export interface MachineStarted {
  installed: Promise<void>;
  started: Promise<Started | null>;
  app: Promise<void>;
}

/**
 * The machine's part of a current copy of the plugin's start (the hooks module's end of the pipe, src/pipe/main.ts): the wake hook and the runner's copy
 * (src/install), then the runner (src/runner/start.ts), which replaces one running older code. The
 * runner answers for the machine's rooms and reports every session. Not
 * while the plugin is disabled for the machine, though a session's project enables it; and not once
 * Claude Code was opted out (wake.ts), though another agent has a runner here. Then, in the
 * background (`app`), the desktop app this version names, which takes over from the node runner once
 * it is in place.
 */
export function startMachine(o: MachineStart): MachineStarted {
  const { claudeDir } = o.place;
  const self = path.join(o.here, "data-layer.js");
  const root = path.join(o.here, "..");
  const install = () => installWake({ ...o.place, settings: path.join(claudeDir, "settings.json") }, self, path.join(o.here, "wake.js"), { auto: true, runnerFrom: root, findClaude: o.findClaude, linkHandler: o.linkHandler, loginItem: o.loginItem });
  const start = async () => {
    if ((await pluginState(o.place, self)) !== "enabled") return null;
    return (await readWakeRecord(claudeDir)).disabled ? "not-installed" : startRunner({ claudeDir, spawn: o.spawn, open: o.open });
  };
  return inOrder({ ...o, claudeDir, root, copy: () => pluginCopy("claude-code", root), install, start, failed: "couldn't install the wake hook" });
}

export interface OtherMachineStart extends OnThisComputer {
  claudeDir: string;
  agent: OtherAgent;
  /** What its install records of the agent (codexSetUp). */
  setUp: AgentSetUp;
  /** The plugin's folder this runs from, with its dist/ in it. */
  root: string;
}

/**
 * The machine's part of the start of an agent's plugin other than Claude Code's: the same as
 * startMachine, but for Claude Code's settings.json, which it never reads or writes. A copy older
 * than another agent's in place installs no files and no app, and starts the runner that is there.
 * `started` is null, and no runner is started, while the plugin is off in the agent, and once the
 * agent no longer has it, when nothing is installed either.
 */
export function startMachineFor(o: OtherMachineStart): MachineStarted {
  return inOrder({
    ...o,
    copy: () => pluginCopy(o.agent, o.root),
    install: () => installMachinePart(o),
    start: async () => ((await setUpState(o.setUp)) === "enabled" ? startRunner({ claudeDir: o.claudeDir, spawn: o.spawn, open: o.open }) : null),
    failed: "couldn't install Isoplan's files",
  });
}

function inOrder(o: OnThisComputer & { claudeDir: string; root: string; copy: () => Promise<PluginCopy>; install: () => Promise<string[]>; start: () => Promise<Started | null>; failed: string }): MachineStarted {
  const said = (err: unknown) => String((err as Error)?.message ?? err);
  const installed = o.install().then(
    (changes) => changes.forEach((text) => o.log(text)),
    (err: unknown) => o.log(`${o.failed}: ${said(err)}`),
  );
  const started = installed.then(o.start).catch(() => null);
  const app = started
    .then(async (runner) => {
      // A newer copy of the plugin in another agent has installed the app it names (runner-copy.ts).
      if (!o.app || runner === null || (await isNewerInPlace(o.claudeDir, await o.copy()))) return;
      const { changes } = await installApp({ ...o.app, claudeDir: o.claudeDir, from: o.root });
      changes.forEach((text) => o.log(text));
      if (changes.length) await o.start();
    })
    .catch((err: unknown) => o.log(`couldn't install the desktop app: ${said(err)}`));
  return { installed, started, app };
}
