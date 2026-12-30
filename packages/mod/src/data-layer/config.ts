// The data layer's settings: the mod's config.json, overridden per key by the person's own
// ~/.claude/isoplan/config.json. A user value that is missing, null or the wrong shape leaves that
// key at the mod's default.
//
// The plugin reports to every office server in `servers` (#105), each `{ "label", "server" }`, the
// label naming it in the status line; without a usable one, to `server` alone, labelled by its host.
// The mod's own `server` is empty, so a fresh install reports to no office until Connect Claude Code
// adds one (a development office is set in the person's config.json like any other).

import type { MaybePromise, Stat } from "./git.js";

export interface Config {
  /** The office server's data-layer address: wss://, or ws:// to this machine, or anywhere with allowPlainWs; empty for none. */
  server: string;
  /** Lets `server` be plain ws:// to another machine, which sends facts and credentials unencrypted. */
  allowPlainWs: boolean;
  /** A `server` set to plain ws:// to another machine without allowPlainWs: not used, and said why. */
  plainRefused?: string;
  /** The office servers to report to, each `{ label, server }`, in place of `server` (officesOf). */
  servers: unknown[];
  activeMinutes: number;
  idleMinutes: number;
  lightsOffHours: number;
  quietSeconds: number;
  stalledMinutes: number;
  /** How long an agent's check-in on another (a message sent, its output read) stays in the facts. */
  checkInSeconds: number;
  touchedWindowMinutes: number;
  /** How long an agent's note about a file another agent changed too waits for the two sides' Isoplan apps to find out whether git could merge the two (src/conflicts), from when its own change is in the file. */
  conflictCompareSeconds: number;
  /** The most lines one side of such a conflict sends the other, encrypted; with more, the agent checks in git as before. */
  conflictLinesMax: number;
  touchedTools: string[];
  shellTools: string[];
  helperPrompts: string[];
  streamSeconds: number;
  tailBytes: number;
  gitCacheSeconds: number;
  /** A session folder git can't place is a workspace when it holds between one and this many repos directly. */
  workspaceRepos: number;
  /** How long what is known of a session that a coding agent's hooks tell of is kept after it was last heard of (agent-events/saved-state.ts). */
  agentSessionKeepDays: number;
  /** Such a session has ended once its agent's connection to the runner has been gone for this long. */
  agentGoneSeconds: number;
  /** It has ended too once its footer, which its agent draws about once a second while the session is open, hasn't been for this long. */
  footerQuietSeconds: number;
  /** A session whose footer hasn't been read for this long isn't on a screen now: longer than between two reads, about a second. */
  footerSilentSeconds: number;
  /** How long before its window ended a session's footer may have been read last, for that window to be the one that showed it (runner/closed-windows.ts). */
  windowEndSeconds: number;
  /** How soon after one session's footer was read last another's is first read, where the other took its place in the same window (runner/left-for-another.ts). */
  sameWindowSeconds: number;
  /** An agent of it whose model call failed has ended its turn once nothing has followed for this long (agent-events/turns.ts). Codex makes the call again within seconds, unless it has no network or its server asks for a longer wait. */
  failedCallSeconds: number;
  /** The session is open on a screen now when its footer was drawn, or its agent did something, within this long. */
  footerFreshSeconds: number;
  /** How often the list of repos the office takes is checked again (approved.ts). */
  approvedRefreshMinutes: number;
  /** A copy of that list not confirmed by the server for this long approves nothing. */
  approvedMaxAgeMinutes: number;
  /** How often the plugin looks for a newer version of itself and installs it (src/update), in Claude Code and in Codex; 0 turns that off. */
  updateCheckHours: number;
  /** How long the runner, reporting a session whose transcript has nothing to report yet, waits for it before it stops. */
  factsWaitSeconds: number;
  /** How often a session's hooks module tries the runner's pipe again while it can't be reached (src/pipe/client.ts). */
  runnerRetrySeconds: number;
  /**
   * How long a session's start waits for the Isoplan app to answer with its notices (src/pipe/notices.ts,
   * isoplan-app#469), starting it first when it isn't running; the band above the prompt says Isoplan is
   * starting meanwhile, and after this the notices come once the app is reached.
   */
  noticesWaitSeconds: number;
  /**
   * The band's remind-me-later choices (`0: later`, isoplan-app#469), in minutes from the press: each
   * one a button, labelled from its value. A handover snoozed this way hides in every session on this
   * machine until then.
   */
  remindLaterMinutes: number[];
  /** The band's last remind-me-later choice: tomorrow at this hour, local time (9.5 is 9:30). */
  remindLaterTomorrowHour: number;
  /** How long a session that handed work over stays askable after its handover is taken (the runner answers its questions). */
  handoverAskableDays: number;
  /** How long a hook of Codex's is held for Isoplan's app to answer it; Codex itself gives most of them 10 s. */
  codexHookAnswerSeconds: number;
  /** At most how often Isoplan's app is told that a Codex session is still on a screen: less than a second, so that it is with each read of the footer (`footerSilentSeconds`). */
  codexFooterTellSeconds: number;
  /**
   * The room Isoplan's part of Codex's footer keeps to, for all but what the person must see whole: Codex
   * gives a footer four rows at most and says nothing of the window's size, so this is for the narrowest
   * one it should read on, and leaves the last row to Codex's own items.
   */
  codexFooterRows: number;
  codexFooterColumns: number;
  /** How long Codex may take to say whether the person let Isoplan's hooks run, and how soon it is asked again when it couldn't. */
  codexHooksCheckSeconds: number;
  /** How long after a Codex, or the app itself, has started no check is made for a newer version of its plugin (src/update/codex-updates.ts): Codex looks itself then, and gives each of the few git commands that takes 30 s. */
  codexOwnUpdateCheckSeconds: number;
  /** The most a tool of Isoplan's answers Codex's model with, in bytes: Codex cuts the middle out of a longer answer without saying so. */
  codexToolAnswerMaxBytes: number;
  /** The longest a menu of Isoplan's in Codex waits for an office or for Isoplan's app: to read the settings, and for a change. */
  codexMenuWaitSeconds: number;
  /** How long the code that confirms a settings change can be typed, where Codex shows Isoplan's menus as numbered lists. */
  codexConfirmCodeSeconds: number;
  /** Where Codex refused to start its agent for a note, after how many seconds each further try is made; then the note waits for the agent's next turn. */
  codexQueueAgainSeconds: number[];
  /** How long a Codex session's first prompt is held, for a person with a footer of their own, until it is known whether a handover waits. */
  codexFirstPromptWaitSeconds: number;
  /** How long a person who joins a multiplayer session in their Codex session waits for its office before they are told that it is slow, and then for a look at the owner's branch. */
  codexJoinWaitSeconds: number;
  /** How long Isoplan goes on trying to join one whose office gives no answer, before the session goes on without. */
  codexJoinGiveUpMinutes: number;
  /** While one waits, how often Codex is asked whether such a person has opened a session that could take it. */
  codexPopupLookSeconds: number;
  /** The Isoplan accounts address a person's profile lives on (isoplan-app#531). */
  accounts: string;
  /** Whether this computer counts its person's sessions for their Isoplan profile. The counts stay here until they connect it to their account. */
  countUsage: boolean;
  /** How often a computer with no profile connected counts, in hours: often enough that nothing Claude Code deletes is missed. A connected one counts before each time it sends. */
  countUsageHours: number;
  /** How many active days counted on this computer before the profile is offered, once. */
  profileOfferDays: number;
}

export interface ConfigIo {
  stat(path: string): MaybePromise<Stat | null>;
  read(path: string): MaybePromise<string>;
}

export async function loadConfig(io: ConfigIo, defaultsPath: string, userPath: string): Promise<Config> {
  const config = await loadSettings<Config>(io, defaultsPath, userPath);
  const asked = (await readJson(io, userPath, true)).server;
  if (typeof asked === "string" && URL.canParse(asked) && new URL(asked).protocol === "ws:" && !LOOPBACK.has(new URL(asked).hostname)) {
    if (config.allowPlainWs) config.server = asked;
    else config.plainRefused = asked;
  }
  return config;
}

/** One office server the plugin reports to. */
export interface Office {
  /** Its short name in the status line. */
  label: string;
  /** Its data-layer address. */
  server: string;
  /** Plain ws:// to another machine without allowPlainWs: not used, and said why. */
  plainRefused?: true;
  /**
   * The server a version before #105 reports to (config.json's `server`): its pairing lock and
   * released reports stay where that version keeps them, so the two never pair it at once.
   */
  legacy?: true;
}

/**
 * The offices to report to: each entry of `servers` with a ws:// or wss:// address (ws:// goes only
 * to this machine unless allowPlainWs; to another it is kept, to say why it isn't used), once per
 * address; with none, `server` alone, and with no `server` either, none. An entry without a label is
 * labelled by its host, and a label already taken gets -2, -3 and so on, so each names one office.
 */
export function officesOf(config: Config): Office[] {
  const offices: Office[] = [];
  const add = (server: string, label: string, refused: boolean) => {
    let unique = label;
    for (let n = 2; offices.some((o) => o.label.toLowerCase() === unique.toLowerCase()); n++) unique = `${label}-${n}`;
    offices.push({ label: unique, server, ...(refused && { plainRefused: true as const }), ...(server === config.server && { legacy: true as const }) });
  };
  for (const entry of config.servers) {
    const { label, server } = (entry ?? {}) as { label?: unknown; server?: unknown };
    if (typeof server !== "string" || !URL.canParse(server) || !["ws:", "wss:"].includes(new URL(server).protocol) || offices.some((o) => o.server === server)) continue;
    add(server, (typeof label === "string" && label.trim()) || new URL(server).host, !config.allowPlainWs && !isWebSocketUrl(server));
  }
  const single = config.plainRefused ?? config.server;
  if (!offices.length && URL.canParse(single)) add(single, new URL(single).host, !!config.plainRefused);
  return offices;
}

/** The office `--office` names: by its label (in any case), its address, or its address's host. */
export function officeNamed(offices: readonly Office[], name: string): Office | undefined {
  const n = name.trim();
  return offices.find((o) => o.label.toLowerCase() === n.toLowerCase()) ?? offices.find((o) => o.server === n || new URL(o.server).host === n.toLowerCase());
}

/**
 * The same per-key override for any settings file of the mod's, such as the runner's runner.json. A
 * block of settings (an object, such as runner.json's `expertCreationSuggestions`) is overridden per key inside it.
 */
export async function loadSettings<T>(io: ConfigIo, defaultsPath: string, userPath: string): Promise<T> {
  return overridden(await readJson(io, defaultsPath), await readJson(io, userPath, true)) as T;
}

const isBlock = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function overridden(defaults: Record<string, unknown>, user: Record<string, unknown>): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    if (isBlock(fallback)) config[key] = overridden(fallback, isBlock(user[key]) ? user[key] : {});
    else config[key] = fits(key, user[key], fallback) ? atMostLongestWait(key, user[key]) : fallback;
  }
  return config;
}

// Keys used as a byte count or a file offset, which must be whole numbers.
const BYTE_KEYS = new Set(["tailBytes"]);

// Keys with a floor above zero. The read pace is one: a pass every few milliseconds would spin the
// machine; the app's process listing and the tray's refresh (its menu, its pairing window and the
// runner's list of sessions for it) are others. So is the most words in a session's name, since the
// naming prompt asks for at least 3.
const FLOORS = new Map([
  ["streamSeconds", 0.25],
  ["processRefreshSeconds", 1],
  ["trayRefreshSeconds", 1],
  ["namingMaxWords", 3],
]);

// Every number in config.json is a window or a size, so it must be finite and above zero; a
// window in ZERO_OFF may also be 0, which turns its feature off.
const ZERO_OFF = new Set(["lightsOffHours", "updateCheckHours"]);

function fits(key: string, value: unknown, fallback: unknown): boolean {
  if (key === "server") return typeof value === "string" && isWebSocketUrl(value);
  if (typeof fallback === "number") {
    if (BYTE_KEYS.has(key)) return Number.isSafeInteger(value) && (value as number) > 0;
    if (ZERO_OFF.has(key) && value === 0) return true;
    return typeof value === "number" && Number.isFinite(value) && value > 0 && value >= (FLOORS.get(key) ?? 0);
  }
  if (Array.isArray(fallback)) return Array.isArray(value);
  return value != null && typeof value === typeof fallback;
}

// A key in seconds or minutes may be how long a timer waits, and setTimeout waits at most 2^31-1 ms
// (about 24.8 days): past that it fires at once (#53). So such a key is at most half that, in its
// unit, since runnerRetrySeconds and drivenCloseSeconds are each waited on twice over: a huge number
// set to mean "never" waits about 12 days. A key in hours or days is an age compared with the clock,
// never a timer's wait, so it may run longer.
const LONGEST_WAIT_MS = (2 ** 31 - 1) / 2;
const UNIT_MS = { Seconds: 1000, Minutes: 60000 };

function atMostLongestWait(key: string, value: unknown): unknown {
  const unit = /(Seconds|Minutes)$/.exec(key)?.[1] as keyof typeof UNIT_MS | undefined;
  return unit && typeof value === "number" ? Math.min(value, Math.floor(LONGEST_WAIT_MS / UNIT_MS[unit])) : value;
}

// wss:// anywhere; cleartext ws:// only to this machine, since the facts name files and agents' work.
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

function isWebSocketUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "wss:" || (url.protocol === "ws:" && LOOPBACK.has(url.hostname));
}

async function readJson(io: ConfigIo, p: string, optional = false): Promise<Record<string, unknown>> {
  if (optional && !(await io.stat(p))) return {};
  try {
    // A byte order mark, as Windows PowerShell's Set-Content -Encoding utf8 writes, isn't JSON.
    const text = await io.read(p);
    const value: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch (err) {
    // A broken override must not take the data layer down; a broken mod default is a bug to see.
    if (optional) return {};
    throw err;
  }
}
