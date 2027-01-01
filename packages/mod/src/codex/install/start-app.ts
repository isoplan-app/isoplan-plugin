// Starting Isoplan's app from a Codex session, as its link finds that it isn't running (runner-link/link.ts).
//
// A session outlives its plugin: removed or turned off in Codex, it leaves the servers of the sessions that
// are open running, and the first thing they see of it is that the app has gone. Started again then, the app
// came back in the middle of its own uninstall, and left a file behind. So the plugin is looked for first,
// and without it this does what the start at login does (wake/outside.ts): the app runs only while another
// agent here has the plugin on, and an uninstall that nothing is at any more is taken up again.

import { setUpState, type AgentSetUp } from "../../install/agents-set-up.js";
import type { Paths } from "../../install/install.js";
import { startRunner, type Started, type StartOptions } from "../../runner/start.js";
import { startFromOutside } from "../../wake/outside.js";

export interface StartApp {
  /** Isoplan's place on this computer, and where Claude Code says whether it has the plugin. */
  paths: Paths;
  /** Where this session's own plugin is (codexSetUp). */
  setUp: AgentSetUp;
  spawn: StartOptions["spawn"];
  open?: StartOptions["open"];
}

/** What it did: "not-installed" also where there is no plugin any more for which the app would run. */
export async function startApp({ paths, setUp, spawn, open }: StartApp): Promise<Started> {
  if ((await setUpState(setUp)) === "enabled") return startRunner({ claudeDir: paths.claudeDir, spawn, open });
  const did = await startFromOutside({ paths, spawn, open });
  return did === "started" || did === "running" || did === "held-off" ? did : "not-installed";
}
