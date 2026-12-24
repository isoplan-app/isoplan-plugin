// Noticing, from the runner, that an agent other than Claude Code no longer has the plugin
// (src/install/agents-set-up.ts), so its part is taken out, and with the last agent everything. No
// agent runs anything of a plugin's as it is uninstalled. For Claude Code's the wake hook notices, at
// the next prompt (src/wake/main.ts); where Claude Code has no Isoplan there is no such hook, and
// the runner is what still runs.
//
// The uninstall is wake.mjs's (`--uninstall`), as from the hook. It stops the runner and all the
// runner started (killTree), so it is started where that doesn't reach it (start-outside-caller.ts).

import { agentStates } from "../install/agents-set-up.js";
import { wakeScriptPath } from "../install/machine-part.js";
import type { Place } from "../install/state.js";
import { isUninstalling } from "../install/uninstall-lock.js";
import { machineNode } from "./claude-binary.js";
import { startProgramOutsideCaller } from "./start-outside-caller.js";

// How often it looks: a few file reads each time.
const LOOK_MS = 60000;

// With the machine's node: in the desktop app the runner runs on the app's own Bun, whose folder the uninstall removes.
const startUninstall = (args: string[], cwd: string) => startProgramOutsideCaller(machineNode(), args, cwd, process.env);

/** Starts the background uninstall if an agent other than Claude Code no longer has the plugin, unless one is running or holding off. True when it did. */
export async function uninstallIfGone(place: Place, start: (args: string[], cwd: string) => unknown = startUninstall): Promise<boolean> {
  const gone = Object.entries(await agentStates(place)).some(([agent, state]) => agent !== "claude-code" && state === "uninstalled");
  if (!gone || (await isUninstalling(place.claudeDir))) return false;
  // Started in the config folder, never inside the isoplan folder it removes.
  await start([wakeScriptPath(place.claudeDir), "--uninstall"], place.claudeDir);
  return true;
}

/** Looks every minute, for as long as the runner runs. */
export function watchForUninstalledPlugins(place: Place, log: (text: string) => void): void {
  setInterval(() => {
    uninstallIfGone(place).then(
      (did) => did && log("a coding agent no longer has the Isoplan plugin: taking out what was set up for it"),
      (err: unknown) => log(`couldn't look at which coding agents have the Isoplan plugin: ${String((err as Error)?.message ?? err)}`),
    );
  }, LOOK_MS).unref();
}
