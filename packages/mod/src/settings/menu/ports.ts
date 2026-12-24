// What the settings menu needs done outside itself. Claude Code's hooks module does each through
// dist/settings.js and its own API (hooks/settings-menu.ts); another agent's menu does them its own way.

import type { SettingsLook } from "../main.js";
import type { ChangeDone, SettingsChange } from "../office.js";

/** A command of Isoplan's, with its arguments as typed. */
export interface WaitingCommand {
  command: string;
  args: string;
}

export interface SettingsMenuPorts {
  /** Reads the offices on this computer, with what the person may change in each; null when it can't. */
  look(): Promise<SettingsLook | null>;
  /**
   * Makes a change, with the key the runner gave this session's own Isoplan, which this side holds:
   * the menu never has it. Only a pick the person made themselves may get here.
   */
  change(server: string, change: SettingsChange): Promise<ChangeDone>;
  /** Reads a typed repo as a checkout's remote is: the project, or why it names none. */
  typedRepo(text: string): Promise<{ project?: { id: string }; error?: string }>;
  /** Opens a page in the person's browser: null once it opened, else why it didn't. */
  openPage(url: string): Promise<string | null>;
  /** The menu changed: it is to be drawn again. */
  redraw(): void;
  /** Tells the person something to keep, such as an invite's link, beside the menu. */
  say(text: string): void;
  /** Runs a command again, now the repo it waited for is in the office. Its own failures are its own to tell. */
  rerun(command: WaitingCommand): Promise<void>;
}
