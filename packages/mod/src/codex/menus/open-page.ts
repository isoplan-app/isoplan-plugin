// Opens a page in the person's browser from a menu of Isoplan's. Codex ends all that its MCP servers
// started once the session is closed, on Windows a browser that wasn't open yet with it, so it is started
// outside of them (runner/start-outside-caller.ts), with no window but the browser's own. In a test, which
// sets $ISOPLAN_NO_OS_REGISTRATION as an install's does, none is opened on the screen of whoever runs it.

import os from "node:os";
import { browserCommand } from "../../open-url/open-url.js";
import { startProgramOutsideCaller } from "../../runner/start-outside-caller.js";

/** Null once it was handed to the browser, else why it wasn't. */
export async function openPage(url: string, start: typeof startProgramOutsideCaller = startProgramOutsideCaller, platform = process.platform): Promise<string | null> {
  const command = browserCommand(platform, url);
  if (!command) return "it isn't a web link";
  if (process.env.ISOPLAN_NO_OS_REGISTRATION) return "this is a test";
  const [program, ...args] = command;
  // This process's own folder is the plugin's, which Codex may have removed.
  await start(program!, args, os.homedir(), process.env);
  return null;
}
