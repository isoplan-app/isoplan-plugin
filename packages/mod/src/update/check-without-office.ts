// The update check (update.ts) for a session on a computer with no office. A session's own check runs
// in the report the Isoplan app makes for its offices (data-layer/report-session.ts), which there is
// none of here, so a person who has the plugin for their profile alone (isoplan-app#531) would keep
// the version they installed. The session's pipe's end runs it, as that has the session's environment,
// where a person turns updates off; the machine's update lock and record keep sessions from checking
// together. It stops once there is an office.

import os from "node:os";
import path from "node:path";
import { pluginIdOf, pluginState, type Place } from "../install/state.js";
import { claudeBinary, claudeCommand } from "../runner/claude-binary.js";
import { checkForUpdate, commandEnv, gitChoices, START_GAP_MS, updatesOffBy } from "./update.js";

export interface CheckWithoutOffice {
  place: Place;
  /** The plugin's dist/data-layer.js, as Claude Code's records know the copy. */
  self: string;
  /** The session's folder. */
  cwd: string;
  /** config.json's updateCheckHours; 0 checks never. */
  hours: () => Promise<number>;
  log: (text: string) => void;
}

/** Checks now and every `hours`, until the function returned is called. */
export function checkForUpdatesWithoutOffice({ place, self, cwd, hours, log }: CheckWithoutOffice): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const { claudeDir, plugins } = place;
  const id = pluginIdOf(plugins, self);
  const check = async (gapMs: number) => {
    if (!id || !(await hours())) return;
    const off = updatesOffBy(process.env);
    if (off) return log(`not checking for a newer version of the plugin: ${off} is set (FORCE_AUTOUPDATE_PLUGINS=1 turns plugin updates back on)`);
    if ((await pluginState(place, self).catch(() => "enabled")) !== "enabled") return log("not checking for a newer version of the plugin: it is disabled for this machine");
    const binary = await claudeBinary(claudeDir, process.env, process.platform, os.homedir());
    if (!binary) return log("couldn't find the claude binary, so the plugin can't update itself");
    if (stopped) return;
    const checked = await checkForUpdate({ claudeDir, settings: path.join(claudeDir, "settings.json"), plugins, id, cwd, claude: claudeCommand(binary), env: commandEnv(process.env, await gitChoices(cwd)), gapMs });
    for (const text of checked.said) log(`update check: ${text}`);
  };
  const next = async (gapMs: number): Promise<void> => {
    await check(gapMs).catch((err: unknown) => log(`couldn't check for a newer version of the plugin: ${String((err as Error)?.message ?? err)}`));
    const every = (await hours().catch(() => 0)) * 3600000;
    if (stopped || !every) return;
    timer = setTimeout(() => void next(every), every);
    timer.unref();
  };
  void next(START_GAP_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
