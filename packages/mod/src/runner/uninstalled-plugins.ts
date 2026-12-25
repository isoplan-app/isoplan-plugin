// Noticing, from the runner, that an agent other than Claude Code no longer has the plugin
// (src/install/agents-set-up.ts), so its part is taken out, and with the last agent everything; or
// that it is turned off there and on in no other, so the runner stops. No agent runs anything of a
// plugin's as it is uninstalled or turned off. For Claude Code's the wake hook notices, at the next
// prompt (src/wake/main.ts); where Claude Code has no Isoplan there is no such hook, and the runner is
// what still runs.
//
// Both are wake.mjs's to do, as from the hook: `--uninstall`, or, for a plugin turned off, what it does
// at each prompt. It stops the runner and all the runner started (killTree), so it is started where
// that doesn't reach it (start-outside-caller.ts).
//
// What Isoplan has in Codex's own files also goes while the plugin is off there, before the runner stops:
// Codex would tell the person at each hook that it fails (src/codex/install/own-parts.ts). So does what
// it has in the files of one CODEX_HOME that no longer has the plugin, while another still does.

import { takeOutWhereGone, takeOutWhereOff } from "../codex/install/own-parts.js";
import { agentStates, recordInstalledAgain } from "../install/agents-set-up.js";
import { wakeScriptPath } from "../install/machine-part.js";
import type { Place } from "../install/state.js";
import { isUninstalling } from "../install/uninstall-lock.js";
import { machineNode } from "./claude-binary.js";
import { startProgramOutsideCaller } from "./start-outside-caller.js";

// How often it looks: a few file reads each time.
const LOOK_MS = 60000;

// With the machine's node: in the desktop app the runner runs on the app's own Bun, whose folder the uninstall removes.
const startWake = (args: string[], cwd: string) => startProgramOutsideCaller(machineNode(), args, cwd, process.env);

/** Starts the background uninstall if an agent other than Claude Code no longer has the plugin, unless one is running or holding off. True when it did. */
export async function uninstallIfGone(place: Place, start: (args: string[], cwd: string) => unknown = startWake): Promise<boolean> {
  // Tried again at the next look; an uninstall doesn't wait for it.
  await recordInstalledAgain(place.claudeDir).catch(() => {});
  const { "claude-code": claudeCode, ...others } = await agentStates(place);
  const states = Object.values(others);
  // One whose folder isn't there any more goes with Claude Code's, which may have no prompt to notice it by.
  const hasGone = states.includes("uninstalled") || (states.includes("gone") && claudeCode === "uninstalled");
  if (!hasGone || (await isUninstalling(place.claudeDir))) return false;
  // Started in the config folder, never inside the isoplan folder it removes.
  await start([wakeScriptPath(place.claudeDir), "--uninstall"], place.claudeDir);
  return true;
}

/** Starts what stops the runner if the plugin is off in an agent other than Claude Code, or that agent's folder isn't there any more, and it is on in none; one off in Claude Code alone is the wake hook's to notice. True when it did. */
export async function stopIfAllOff(place: Place, start: (args: string[], cwd: string) => unknown = startWake): Promise<boolean> {
  const states = Object.entries(await agentStates(place));
  if (states.some(([, state]) => state === "enabled") || !states.some(([agent, state]) => agent !== "claude-code" && (state === "disabled" || state === "gone"))) return false;
  await start([wakeScriptPath(place.claudeDir)], place.claudeDir);
  return true;
}

/** Looks every minute, for as long as the runner runs. */
export function watchForUninstalledPlugins(place: Place, log: (text: string) => void): void {
  // A file that can't be changed is tried again each time, and said once.
  let failed: string[] = [];
  const look = async () => {
    const failing: string[] = [];
    for (const takeOut of [takeOutWhereOff, takeOutWhereGone]) await takeOut(place.claudeDir).then((changes) => changes.forEach(log), (err: unknown) => failing.push(String((err as Error)?.message ?? err)));
    failing.filter((why) => !failed.includes(why)).forEach(log);
    failed = failing;
    if (await uninstallIfGone(place)) return log("a coding agent no longer has the Isoplan plugin: taking out what was set up for it");
    if (await stopIfAllOff(place)) log("the Isoplan plugin is turned off in every coding agent on this computer: stopping");
  };
  setInterval(() => void look().catch((err: unknown) => log(`couldn't look at which coding agents have the Isoplan plugin: ${String((err as Error)?.message ?? err)}`)), LOOK_MS).unref();
}
