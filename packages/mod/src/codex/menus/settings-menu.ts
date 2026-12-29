// The settings menu of one Codex session: the same menu as Claude Code's band has (settings/menu), with
// what it needs done outside itself done here, in this process, as Codex has no scripts of its own to run
// for it. Nothing it reads leaves this computer, and a change goes to Isoplan's app (change-setting.ts).
//
// Codex has neither a field in a menu nor a key for back, so what a line is for, what leads out of a
// screen, and what tells two choices apart are said here in words of its own (text.ts).

import os from "node:os";
import { CODEX_WORDS } from "../../agent-words.js";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { cachedRemoteNames } from "../../data-layer/remote-names.js";
import { readSettingsLook } from "../../settings/look.js";
import { createSettingsMenu, type SettingsMenu } from "../../settings/menu/menu.js";
import type { SettingsMenuPorts, WaitingCommand } from "../../settings/menu/ports.js";
import type { SettingsMenuItem, SettingsScreen } from "../../settings/menu/views.js";
import { typedRepo } from "../../settings/typed-repo.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { changeSetting } from "./change-setting.js";
import type { LineToType, OpenMenu } from "./open-menu.js";
import { openPage } from "./open-page.js";
import { emailTypedText, PERSON_LABELS, repoTypedText, SETTINGS_LEFT_TEXT, TYPE_EMAIL, TYPE_REPO } from "./text.js";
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

const isWayOut = ({ does }: SettingsMenuItem) => does.do === "back" || does.do === "close";

/** The choices as Codex has them: a no that goes back is the way back, and what happens to a person is said where it is picked. */
function choicesOf({ items }: SettingsScreen): SettingsMenuItem[] {
  const once = items.filter(isWayOut).length > 1 ? items.slice(0, -1) : items;
  return once.map((item) => {
    const change = item.does.do === "go" && item.does.to.view === "confirm" ? item.does.to.change.op : null;
    return change === "revoke" || change === "remove-person" ? { ...item, label: PERSON_LABELS[change] } : item;
  });
}

/** What the screen's field is for. */
function lineOf(screen: SettingsScreen | null): LineToType {
  const typed = screen?.field?.typed || null;
  return screen?.items[0]?.does.do === "check-repo" ? { ...TYPE_REPO, typed: typed && repoTypedText(typed) } : { ...TYPE_EMAIL, typed: typed && emailTypedText(typed) };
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
      screen() {
        const screen = settings.screen();
        return screen && { ...screen, items: choicesOf(screen) };
      },
      line: () => (settings.hasField() ? lineOf(settings.screen()) : null),
      fill: (text) => (settings.fill(text), settings.screen()?.items[0]),
      isWayOut: (item) => isWayOut(item as SettingsMenuItem),
      back: settings.back,
      close: settings.close,
      // It is given back a choice it showed.
      pick: async (item) => (await settings.pick(item as SettingsMenuItem), null),
      kept: () => kept.splice(0),
    },
  };
}
