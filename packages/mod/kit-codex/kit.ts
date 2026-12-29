// A real Codex with Isoplan in it, for one test: a made-up computer with the plugin as it is built, a
// stand-in model that plays the test's script, a stand-in office, and Isoplan's own app between them.
//
//   const kit = await codexKit({ approvals: "on-request" }, { edit: [editStep("*** Update File: cart.ts\n@@\n-…")] });
//   const codex = await kit.open();
//   await codex.type("RUN:edit");
//   await expect.poll(() => kit.office.agents().size).toBe(1);
//
// No file of the person's is changed, and none of their sessions, settings or sign-ins is used; what Codex
// reads of theirs all the same is in made-up-computer.ts. Nothing is left: as the test ends every window is
// closed and the folders removed, and a process still running then fails the test (and is stopped). So does
// a hook of Isoplan's that Codex showed the person as failed, whatever the test was about.

import fs from "node:fs";
import { onTestFinished } from "vitest";
import { prepareBackgroundServer, stopBackgroundServer } from "./background-server.js";
import { makeCodexHome, type CodexHomeOptions } from "./codex-home.js";
import { connectComputer, isoplanApp, type IsoplanApp } from "./isoplan-app.js";
import { makeComputer, type Computer } from "./made-up-computer.js";
import { startOffice, type Office, type OfficeOptions } from "./office.js";
import { processesHere, stillRunning, thoseRunning, withDescendants, type ProcessHere } from "./processes.js";
import { holdRunnersPlace, stopInstalledApp } from "./runners-place.js";
import { KEYS, openScreen, sleep, type Screen } from "./screen.js";
import { startModel, type ScriptedModel, type Step } from "./scripted-model.js";

export { editStep, isoplanToolStep, shellStep, subagentStep, waitForSubagentsStep } from "./scripted-model.js";
export { KEYS, sleep } from "./screen.js";

export interface KitOptions extends CodexHomeOptions {
  /** Codex's windows share its background server, as they do for a person by default; without it each has its own. */
  background?: boolean;
  /** What CODEX_HOME is called. */
  codexFolder?: string;
  /** False: the computer is connected to no office. */
  office?: OfficeOptions | false;
  /** The computer is connected to a second office too, called Office 2 (`kit.secondOffice`). */
  secondOffice?: OfficeOptions;
  /** False: the office is there, and the computer isn't connected to it yet. */
  isConnected?: boolean;
  /** False: Isoplan's app doesn't run until the test starts it (`kit.app.start()`). */
  app?: boolean;
  /** The plugin installs and starts Isoplan's app itself, as on a person's computer, instead of the kit. */
  installs?: boolean;
}

export interface CodexKit {
  computer: Computer;
  model: ScriptedModel;
  office: Office;
  /** The one asked for with `secondOffice`. */
  secondOffice?: Office;
  app: IsoplanApp;
  /** Opens Codex in the repo, and waits until it takes a prompt; hooks the person hasn't trusted are left for them to be asked about. */
  open(o?: { args?: string[]; cols?: number; rows?: number }): Promise<Screen>;
  /** Everything that runs because of this test: Codex's windows, its background server and what they started. */
  processes(): ProcessHere[];
  /** What Isoplan's servers inside Codex wrote to their log. */
  log(): string;
}

export async function codexKit(o: KitOptions = {}, scripts: Record<string, Step[]> = {}): Promise<CodexKit> {
  const since = Date.now();
  const computer = makeComputer(o);
  const model = await startModel(scripts);
  const office = await startOffice(o.office || {});
  const secondOffice = o.secondOffice && (await startOffice(o.secondOffice));
  const screens: Screen[] = [];
  const letGo = o.installs ? () => stopInstalledApp(computer) : holdRunnersPlace(computer);
  let app: IsoplanApp | null = null;

  const processes = () => {
    const all = processesHere();
    // Codex's background server outlives the window that started it, and runs from a copy in this test's own Codex home.
    const background = all.filter(({ command }) => command.toLowerCase().includes(computer.codexHome.toLowerCase()));
    return withDescendants([...thoseRunning(screens, all), ...background].map(({ pid }) => pid), since, all);
  };

  onTestFinished(async () => {
    const started = processes();
    const failed = screens.flatMap((screen) => /Hook failed[^]{0,300}/.exec(screen.text(true)) ?? []);
    const quit = [];
    for (const screen of screens) quit.push(await screen.quit());
    if (o.background) stopBackgroundServer(computer);
    await app?.stop();
    await letGo();
    const left = await stillRunning(started, 10_000);
    await office.close();
    await secondOffice?.close();
    await model.close();
    await fs.promises.rm(computer.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    if (left.length) throw new Error(`still running after Codex was closed:\n${left.map((p) => `${p.pid} ${p.command}`).join("\n")}`);
    if (failed.length) throw new Error(`Codex said a hook failed: ${failed[0]}`);
    if (quit.includes(false)) throw new Error("Codex didn't close when it was asked to");
  });

  const { plugin } = await makeCodexHome(computer, model.url, o);
  if (o.background) prepareBackgroundServer(computer);
  app = isoplanApp(computer, plugin);
  const isConnected = o.office !== false && o.isConnected !== false;
  if (isConnected) connectComputer(computer, [office, ...(secondOffice ? [secondOffice] : [])]);
  if (isConnected && o.app !== false && !o.installs) await app.start();

  return {
    computer,
    model,
    office,
    ...(secondOffice && { secondOffice }),
    app,
    async open({ args = [], cols, rows } = {}) {
      const screen = openScreen(computer, [...(o.background ? [] : ["--no-daemon"]), ...args], { ...(cols && { cols }), ...(rows && { rows }) });
      screens.push(screen);
      if (o.hooks !== "not-trusted") await screen.ready();
      return screen;
    },
    processes,
    log() {
      const file = `${computer.claudeDir}/isoplan/logs/codex.log`;
      return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    },
  };
}

/** Lets every hook run, at the question Codex opens with, as the person does. */
export async function trustAll(screen: Screen): Promise<void> {
  await screen.until(/Trust all and continue/);
  await screen.press(KEYS.down);
  await screen.press(KEYS.enter);
  await sleep(500);
  await screen.ready();
}
