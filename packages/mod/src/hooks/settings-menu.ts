// The settings menu in the band above Claude Code's prompt (isoplan-app#513, #514, #516), and the offer
// to add a repo the office doesn't take before an Isoplan command runs in it (#515). The menu itself, its
// screens and what each pick does, is shared with the other coding agents (settings/menu); this is Claude
// Code's side of it. The hooks module (register.ts) opens it from /isoplan:settings, /isoplan:menu,
// /isoplan:people and /isoplan:repos, draws what `settingsDrawn` gives in the band as it draws the
// handover menu, and passes it the prompt's keys while it is open: ↑/↓ choose, Enter picks, ← or Back go
// up a level, Esc closes.
//
// What it shows comes from dist/settings.js (settings/main.ts): each office on this computer, the
// person's role there, and an admin's repos and people. A change runs dist/settings.js too, with the
// key the runner gave this session's hooks module (a `settings-key` line), on stdin: the runner makes
// a change only with that key (pipe/server.ts), so only a pick here, by the person's own keys, ever
// changes an office's settings; the same script run by the agent can list, never change.
//
// Inviting someone takes their email typed while the menu is open, and Add repo a typed repo: the
// typing goes into the menu's own field, never the prompt box. Enter makes an invite's link, shown to
// copy as the floor shows it, and put in the transcript.
//
// Claude Code reads this module before it runs it: $ goes only to functions named here, so the menu,
// which knows nothing of $, is made over the session's one state with the $ of the event at hand.

import { CLAUDE_CODE_WORDS } from "../agent-words.js";
import type { SettingsLook } from "../settings/main.js";
import { createSettingsMenu, type SettingsMenu } from "../settings/menu/menu.js";
import type { SettingsMenuPorts, WaitingCommand } from "../settings/menu/ports.js";
import { forgetSettingsMenu, newSettingsMenuState } from "../settings/menu/state.js";
import { settingsKeys } from "../settings/menu/text.js";
import type { ChangeDone, SettingsChange } from "../settings/office.js";
import type { Host } from "./host.js";

/** One choice of the menu: its label, and what a pick does. */
export interface SettingsItem {
  label: string;
  pick(): void;
}

/** What the band draws while the menu is open. */
export interface SettingsDrawn {
  title: string;
  /** Dim lines under the title. */
  detail: string[];
  /** The field being typed into, with what is typed so far: the invite's email, or Add repo's repo. */
  typing: string | null;
  /** What came of the last change, and an invite's link. */
  said: string | null;
  link: string | null;
  items: SettingsItem[];
  cursor: number;
  keys: string;
}

let key: string | null = null; // the runner's key for this session's changes
const state = newSettingsMenuState();

const menuWith = ($: Host): SettingsMenu => createSettingsMenu(portsWith($), CLAUDE_CODE_WORDS, state);

function portsWith($: Host): SettingsMenuPorts {
  return {
    look: () => readLook($),
    change: (server, change) => sendChange($, server, change),
    typedRepo: (repo) => readTypedRepo($, repo),
    openPage: (url) => openPage($, url),
    redraw: () => redraw($),
    say: (text) => say($, text),
    rerun: (command) => rerun($, command),
  };
}

function redraw($: Host): void {
  try {
    $.ui.invalidate!("ui.render"); // throws when the host has no invalidate
  } catch {
    // Drawn again at its next draw.
  }
}

function say($: Host, text: string): void {
  $.ui.log(`Isoplan: ${text}`);
}

// Runs dist/settings.js for this session, with `stdin`: nothing for a look, else a change or a typed repo.
async function settingsScript($: Host, stdin: string): Promise<{ exitCode: number; stdout: string }> {
  const cwd = await $.session.cwd();
  return $.process.run(["node", $.plugin.root.replace(/\\/g, "/") + "/dist/settings.js", "--session", await $.session.id(), "--cwd", cwd], { cwd, stdin, timeoutMs: 60000 });
}

async function readLook($: Host): Promise<SettingsLook | null> {
  const r = await settingsScript($, "");
  return r.exitCode === 0 ? (JSON.parse(r.stdout) as SettingsLook) : null;
}

async function sendChange($: Host, server: string, change: SettingsChange): Promise<ChangeDone> {
  return JSON.parse((await settingsScript($, JSON.stringify({ server, key: key ?? "", change }))).stdout) as ChangeDone;
}

async function readTypedRepo($: Host, repo: string): Promise<{ project?: { id: string }; error?: string }> {
  return JSON.parse((await settingsScript($, JSON.stringify({ repo }))).stdout) as { project?: { id: string }; error?: string };
}

// Through dist/open-url.js, as the handover menu's Open summary is.
async function openPage($: Host, url: string): Promise<string | null> {
  const r = await $.process.run(["node", $.plugin.root.replace(/\\/g, "/") + "/dist/open-url.js", url], { timeoutMs: 30000 });
  return r.exitCode === 0 ? null : r.stdout.trim() || `exit code ${r.exitCode}`;
}

// The command that waited for the repo, run again now it is in the office.
async function rerun($: Host, then: WaitingCommand): Promise<void> {
  try {
    await $.command!.run!({ command: then.command, args: then.args });
  } catch (err) {
    say($, `the repo is in the office now; run /${then.command} again (${String((err && (err as Error).message) || err)}).`);
  }
}

/** The key from the runner's `settings-key` line, for this session's changes. */
export function settingsKeyCame(k: string): void {
  key = k;
}

/** A new session id, or the runner gone: the menu closes and the key goes with the registration. */
export function settingsForgotten(): void {
  key = null;
  forgetSettingsMenu(state);
}

export const settingsOpen = () => state.stack !== null;

/** Opens the menu at its list of offices, or at a section of the first office where the person is an admin. */
export function openSettings($: Host, section: "home" | "repos" | "people" = "home"): void {
  void menuWith($).open(section);
}

export function closeSettings($: Host): void {
  menuWith($).close();
}

/** What the band draws for the menu as it stands; null when closed. */
export function settingsDrawn($: Host): SettingsDrawn | null {
  const menu = menuWith($);
  const screen = menu.screen();
  if (!screen) return null;
  return {
    title: screen.title,
    detail: screen.detail,
    typing: screen.field?.text ?? null,
    said: screen.said?.text ?? null,
    link: screen.link ?? screen.said?.link ?? null,
    items: screen.items.map((item) => ({ label: item.label, pick: () => void menu.pick(item) })),
    cursor: menu.cursor(),
    keys: settingsKeys(menu.hasBack()),
  };
}

/** A key at the prompt while the menu is open: whether the menu took it. */
export function settingsKey($: Host, k: string): boolean {
  const menu = menuWith($);
  const screen = menu.screen();
  if (!screen) return false;
  if (k === "up" || k === "down") menu.move(k === "up" ? -1 : 1);
  else if (k === "return") void menu.pick(screen.items[menu.cursor()]!);
  else if (k === "escape") menu.close();
  else if (k === "left") menu.back();
  else if (menu.hasField() && (k === "backspace" || k === "delete")) menu.fill(state.typed.slice(0, -1));
  else return false;
  return true;
}

/**
 * An edit of the prompt box while the menu is open: in the invite view or Add repo's typed repo, what
 * was typed or pasted goes into the field, and the box stays empty; anywhere else, typing closes the menu and goes in as typed.
 * The box as the hook leaves it, or null to let the edit go on.
 */
export function settingsEdit($: Host, e: { inputText: string }): { text: string; cursor: number } | null {
  if (!settingsOpen() || !e.inputText) return null;
  const menu = menuWith($);
  if (!menu.hasField()) {
    menu.close();
    return null;
  }
  menu.fill(state.typed + e.inputText);
  return { text: "", cursor: 0 };
}

/**
 * Before an Isoplan command that needs the office to take this repo (#515): an admin is offered to add
 * it in the band, and a member is told whom to ask. The command's own answer in either case; null to let it run.
 */
export async function offerBeforeCommand($: Host, command: string, args: string): Promise<{ text: string } | null> {
  const text = await menuWith($).offerBefore({ command, args });
  return text === null ? null : { text };
}
