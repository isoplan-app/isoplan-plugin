// One check for a newer version of the plugin in Codex, for each CODEX_HOME that has it on. It is Codex's
// own command, `codex plugin marketplace upgrade <marketplace>`, for the marketplace the plugin came from
// and no other. Codex runs the same by itself, but only as its server starts, and one that sessions share
// runs on for days.
//
// What it does, tested with Codex 0.178.0 and 0.180.0, or where it says so read in their source:
// - It asks the marketplace's git repo for its newest commit, and does nothing more when it has that one.
//   Else it fetches the marketplace anew and puts the plugin's folder in place, also where only the commit is
//   new and not the version. config.toml and hooks.json stay as they are, so the person's approval of the
//   hooks holds.
// - One pinned to a ref (`ref` in config.toml) stays at that ref, whatever is newer (source).
// - One added from a folder isn't upgraded, and the command fails, so it isn't run there (source).
// - Two at once: the later one to finish finds the marketplace changed and fails (source). Where that is
//   Codex's own, it says so in the person's window. So none is made while a Codex that has just started may
//   be at it.
//
// Codex documents no setting that turns its plugin updates off (Dec 2026). Its config.toml knows
// `auto_update` for a marketplace, which nothing in it acts on yet: a person who wrote `false` there wants no
// updates by themselves, so that is kept to. updateCheckHours 0 turns these checks off for all.

import fs from "node:fs/promises";
import { configPath } from "../codex/install/own-parts.js";
import { codexHomesIn } from "../codex/install/files-record.js";
import { codexProcesses, startedAt } from "../codex/window/codex-processes.js";
import { otherAgents, setUpState, type AgentSetUp } from "../install/agents-set-up.js";
import { isThere } from "../install/folder-gone.js";
import { tomlFlag, tomlString } from "../install/toml-flag.js";
import { codexEnv } from "../runner/codex-answerer.js";
import { readCodexRecord } from "../runner/codex-record.js";
import { codexUpdateLockPath, codexUpdateRecordPath } from "./codex-update-files.js";
import { isDue, oneCheck, type Checked } from "./one-check.js";
import { failureOf, linesOf } from "./said.js";
import { COMMAND_TIMEOUT_MS, commandEnv, gitChoices, runHidden } from "./update.js";

/** No check was made, as a Codex has just started and looks itself: ask again soon. */
export const CODEX_IS_STARTING = "codex-is-starting";

// The most of what Codex printed that goes to the log.
const SAID_CHARS = 1000;

export interface CodexCheck {
  claudeDir: string;
  /** Skipped when a check started this recently. */
  gapMs: number;
  /** How long a Codex that has started may take to look itself. */
  ownCheckMs: number;
  /** When each Codex that runs here started, in ms; null when that can't be told. */
  codexStarts?: () => Promise<number[] | null>;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

/** The marketplace the plugin of this CODEX_HOME came from, where it is one to look in for a newer version; else null. */
async function marketplaceOf(setUp: AgentSetUp): Promise<string | null> {
  // The path alone names it. A plugin that runs from a folder of its own, such as a checkout, has none.
  const marketplace = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/][^\\/]+[\\/]?$/.exec(setUp.plugin)?.[1];
  if (!marketplace || (await isThere(setUp.plugin)) !== true || (await setUpState(setUp)) !== "enabled") return null;
  const config = await fs.readFile(configPath(setUp.home), "utf8").catch(() => "");
  const isWanted = tomlString(config, ["marketplaces", marketplace, "source_type"]) !== "local" && tomlFlag(config, ["marketplaces", marketplace, "auto_update"]) !== false;
  return isWanted ? marketplace : null;
}

async function toCheck(claudeDir: string): Promise<{ home: string; marketplace: string }[]> {
  const entry = (await otherAgents(claudeDir)).codex;
  const homes = new Map([...(entry ? [entry] : []), ...(await codexHomesIn(claudeDir))].map((one) => [one.home, one]));
  const found = await Promise.all([...homes.values()].map(async (one) => ({ home: one.home, marketplace: await marketplaceOf(one) })));
  return found.flatMap(({ home, marketplace }) => (marketplace ? [{ home, marketplace }] : []));
}

/** Those that never look themselves: what hands a session a message, and Codex's commands for plugins. */
const NEVER_LOOKS = new Set(["queue", "plugin"]);
const startsHere = async () => (await codexProcesses())?.filter(({ subcommand }) => !NEVER_LOOKS.has(subcommand)).map(startedAt) ?? null;

/** Checks, unless no Codex here has the plugin to update, one was made within `gapMs` or is running, or a Codex is looking itself. */
export async function checkCodexPlugin({ claudeDir, gapMs, ownCheckMs, codexStarts = startsHere, env = process.env, now = Date.now }: CodexCheck): Promise<Checked | typeof CODEX_IS_STARTING> {
  const skipped: Checked = { ran: false, said: [] };
  const record = codexUpdateRecordPath(claudeDir);
  if (!(await isDue({ record, gapMs, now }))) return skipped;
  const all = await toCheck(claudeDir);
  if (!all.length) return skipped;
  if ((await codexStarts())?.some((at) => now() - at < ownCheckMs)) return CODEX_IS_STARTING;
  return oneCheck({ lock: codexUpdateLockPath(claudeDir), record, gapMs, staleMs: 10 * COMMAND_TIMEOUT_MS, now }, async () => {
    const codex = await readCodexRecord(claudeDir);
    if (!codex) return ["it isn't known here where Codex is, so its plugin can't be updated: Isoplan learns it as a Codex session opens"];
    const said: string[] = [];
    for (const { home, marketplace } of all) {
      const args = ["plugin", "marketplace", "upgrade", marketplace];
      const ofCodex = codexEnv(env, home);
      // In Codex's own folder, where no project's settings or git config are in effect.
      const r = await runHidden([...codex.command, ...args], home, { env: commandEnv(ofCodex, await gitChoices(home, ofCodex)) });
      // All of it in one line: why it failed isn't in the last.
      said.push(`codex ${args.join(" ")}, for ${home}: ${[failureOf(r), linesOf(r.output).join(" ").slice(0, SAID_CHARS)].filter(Boolean).join(": ")}`);
    }
    return said;
  });
}
