// The settings menu of one Codex session: the same menu as Claude Code's band has (settings/menu), with
// what it needs done outside itself done here, in this process, as Codex has no scripts of its own to run
// for it. Nothing it reads leaves this computer, and a change goes to Isoplan's app (change-setting.ts).

import os from "node:os";
import { CODEX_WORDS } from "../../agent-words.js";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { cachedRemoteNames } from "../../data-layer/remote-names.js";
import { readSettingsLook } from "../../settings/look.js";
import { createSettingsMenu, type SettingsMenu } from "../../settings/menu/menu.js";
import type { SettingsMenuPorts, WaitingCommand } from "../../settings/menu/ports.js";
import type { SettingsMenuItem } from "../../settings/menu/views.js";
import { typedRepo } from "../../settings/typed-repo.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { changeSetting } from "./change-setting.js";
import type { OpenMenu } from "./open-menu.js";
import { openPage } from "./open-page.js";
import { SETTINGS_LEFT_TEXT } from "./text.js";
import { within } from "./within.js";

export interface CodexSettingsMenu {
  /** As what works a menu knows it. */
  menu: OpenMenu;
  /** The menu itself, to open it. */
  settings: SettingsMenu;
}

export interface SettingsMenuOptions {
  thread: Thread;
  /** The session's folder. */
  folder: string;
  /** It changed: whoever shows it shows it again. */
  redraw(): void;
  /** The repo a command waited for is in the office now: carries it out, and answers with what the person is told of it. */
  rerun(command: WaitingCommand): Promise<string | null>;
}

export function settingsMenu(parts: CodexParts, { thread, folder, redraw, rerun }: SettingsMenuOptions): CodexSettingsMenu {
  const { claudeDir, config, log } = parts;
  const kept: string[] = [];
  const keep = (text: string | null) => void (text && !kept.includes(text) && kept.push(text));
  const bounded = async <T>(work: Promise<T>) => within((await config()).codexMenuWaitSeconds * 1000, work);
  const ports: SettingsMenuPorts = {
    look: () =>
      bounded(readSettingsLook({ claudeDir, claudeJson: claudePaths(process.env, os.homedir()).json, cwd: folder, config, log })).catch((err: unknown) => {
        log(`the settings couldn't be read: ${String((err as Error)?.stack ?? err)}`);
        return null;
      }),
    async change(server, change) {
      const done = await changeSetting(parts, thread, server, change);
      if (!done.failed) keep([done.text, done.link].filter(Boolean).join(" "));
      return done;
    },
    typedRepo: (text) => bounded(typedRepo(text, { names: cachedRemoteNames(claudeDir) })),
    openPage: (url) => openPage(url),
    redraw,
    say: keep,
    rerun: async (command) => keep(await rerun(command)),
  };
  const settings = createSettingsMenu(ports, CODEX_WORDS);
  return {
    settings,
    menu: {
      leftText: SETTINGS_LEFT_TEXT,
      screen: settings.screen,
      hasField: settings.hasField,
      fill: settings.fill,
      back: settings.back,
      close: settings.close,
      // It is given back the very choice it showed.
      pick: async (item) => (await settings.pick(item as SettingsMenuItem), null),
      kept: () => kept.splice(0),
    },
  };
}
