// What every part of Isoplan inside Codex is given to work with (main.ts makes it). Each part is made by a
// function that takes all of it and uses what it needs, so none has to change how another is made.

import type { Config } from "../data-layer/config.js";
import type { PluginFiles } from "./plugin-files.js";
import type { AskApp } from "./runner-link/ask-app.js";
import type { Threads } from "./thread/thread.js";

export interface CodexParts {
  /** Where Isoplan keeps what is this computer's: Claude Code's folder, whether or not that is here. */
  claudeDir: string;
  /** Codex's own folder, CODEX_HOME. */
  codexHome: string;
  /** The plugin this process was started with. Codex may have removed its folder since, so its files are read from here. */
  plugin: PluginFiles;
  /** config.json as it is now, with the person's own changes. */
  config(): Promise<Config>;
  threads: Threads;
  /** One message to Isoplan's app and its answer. */
  askApp: AskApp;
  /** Writes to Isoplan's own log for Codex, which nobody is shown. */
  log(text: string): void;
}
