// The wake hook's place in Claude Code's settings.json: one command hook on UserPromptSubmit and one
// on Stop, both running <claude dir>/isoplan/wake.mjs (src/wake).
//
// They are found again by this config folder's wake.mjs path in their command, not by a field of
// their own, which Claude Code's settings check might refuse; so an install updates them in place
// and never adds a second, and every other hook and setting is kept, another config folder's wake
// hook too, though the file's formatting comes back normalised (two-space JSON, no byte order mark).
// A settings.json that doesn't parse is left alone.

import { wakeScriptPath } from "../wake/wake.js";
import { normalPath } from "./state.js";
import { readSettings, writeSettings, type Json } from "./whole-file.js";

export const WAKE_EVENTS = ["UserPromptSubmit", "Stop"] as const;
// Seconds Claude Code waits for the hook; it is done long before.
const TIMEOUT_SECONDS = 10;

/** Claude Code's config folder and the settings.json in it the hooks go in. */
export interface SettingsPlace {
  claudeDir: string;
  settings: string;
}

/**
 * The hook's command. Shell form, quoted, with forward slashes, so Git Bash, PowerShell and sh all
 * read the path the same way.
 */
export const wakeCommand = (script: string) => `node "${script.replace(/\\/g, "/")}"`;

/** The script a hook command runs with node, as `node "<script>"` or `node <script>`; null for any other command. */
export function nodeScriptOf(command: string): string | null {
  const m = /^\s*node(?:\.exe)?\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/i.exec(command);
  return m ? (m[1] ?? m[2] ?? m[3])! : null;
}

// Whether a settings hook runs this config folder's wake.mjs, whatever its spelling (quotes,
// slashes, letter case where the file system ignores it); another folder's is left alone.
const isWakeFor = (claudeDir: string) => {
  const script = normalPath(wakeScriptPath(claudeDir));
  return (hook: unknown) => {
    const command = (hook as Json | null)?.command;
    const runs = typeof command === "string" ? nodeScriptOf(command) : null;
    return runs !== null && normalPath(runs) === script;
  };
};

/**
 * Works out what adding or updating the hooks changes, and throws when settings.json can't be merged
 * into, before anything is written; `write` then writes it, when there is something to, and says what.
 */
export async function planWakeHooks({ claudeDir, settings }: SettingsPlace): Promise<{ write(): Promise<string[]> }> {
  const isWake = isWakeFor(claudeDir);
  const current = await readSettings(settings);
  const hooks = (current.hooks ??= {}) as Json;
  if (typeof hooks !== "object" || Array.isArray(hooks)) throw new Error(`${settings}: "hooks" isn't an object; left it alone`);
  const want = { type: "command", command: wakeCommand(wakeScriptPath(claudeDir)), timeout: TIMEOUT_SECONDS };
  const done: string[] = [];
  for (const event of WAKE_EVENTS) {
    const groups = (hooks[event] ??= []) as unknown[];
    if (!Array.isArray(groups)) throw new Error(`${settings}: hooks.${event} isn't a list; left it alone`);
    let found = false;
    let changed = false;
    const kept = groups.filter((group) => {
      const list = (group as Json | null)?.hooks;
      if (!Array.isArray(list) || !list.some(isWake)) return true;
      // The first wake hook is brought up to date; any other is a duplicate and goes.
      (group as Json).hooks = list.flatMap((hook) => {
        if (!isWake(hook)) return [hook];
        if (found) {
          changed = true;
          return [];
        }
        found = true;
        if (JSON.stringify(hook) !== JSON.stringify(want)) changed = true;
        return [want];
      });
      return ((group as Json).hooks as unknown[]).length > 0;
    });
    if (!found) kept.push({ hooks: [want] });
    hooks[event] = kept;
    if (!found) done.push(`added the wake hook to ${settings} on ${event}`);
    else if (changed) done.push(`updated the wake hook in ${settings} on ${event}`);
  }
  return {
    write: async () => {
      if (done.length) await writeSettings(settings, current);
      return done;
    },
  };
}

/** Whether settings.json has a wake hook of this config folder's; null when it can't be read. */
export async function hasWakeHooks({ claudeDir, settings }: SettingsPlace): Promise<boolean | null> {
  const isWake = isWakeFor(claudeDir);
  const current = await readSettings(settings).catch(() => null);
  if (!current) return null;
  const { hooks } = current;
  return !!hooks && typeof hooks === "object" && Object.values(hooks as Json).some((groups) => Array.isArray(groups) && groups.some((g) => Array.isArray((g as Json | null)?.hooks) && ((g as Json).hooks as unknown[]).some(isWake)));
}

/** Takes this config folder's wake hooks out of settings.json, keeping every other hook and setting; says what it changed. */
export async function takeOutWakeHooks({ claudeDir, settings }: SettingsPlace): Promise<string[]> {
  const isWake = isWakeFor(claudeDir);
  const current = await readSettings(settings);
  const changes: string[] = [];
  const hooks = current.hooks as Json | undefined;
  if (hooks && typeof hooks === "object" && !Array.isArray(hooks)) {
    for (const [event, groups] of Object.entries(hooks)) {
      if (!Array.isArray(groups)) continue;
      let removed = false;
      const kept = groups.filter((group) => {
        const list = (group as Json | null)?.hooks;
        if (!Array.isArray(list) || !list.some(isWake)) return true;
        removed = true;
        (group as Json).hooks = list.filter((hook) => !isWake(hook));
        return ((group as Json).hooks as unknown[]).length > 0;
      });
      if (!removed) continue;
      changes.push(`removed the wake hook from ${settings} on ${event}`);
      if (kept.length) hooks[event] = kept;
      else delete hooks[event];
    }
    if (changes.length && !Object.keys(hooks).length) delete current.hooks;
  }
  if (changes.length) await writeSettings(settings, current);
  return changes;
}
