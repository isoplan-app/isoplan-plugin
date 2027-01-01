// One check for a newer version of the plugin in Codex, for each CODEX_HOME that has it on. It is Codex's
// own command, `codex plugin marketplace upgrade <marketplace>`, for the marketplace the plugin came from
// and no other. Codex runs the same by itself, but only as its server starts, and one that sessions share
// runs on for days.
//
// What it does, tested with Codex 0.178.0 and 0.180.0, or where it says so read in their source:
// - It asks the marketplace's git repo for its newest commit, and does nothing more when it has that one.
//   Else it fetches the marketplace anew and puts the plugin's folder in place, also where only the commit is
//   new and not the version. What it puts there is the last release (scripts/codex-release.mjs), so a merge
//   that isn't one changes nothing. config.toml and hooks.json stay as they are, so the person's approval of
//   the hooks holds.
// - One pinned to a ref (`ref` in config.toml) stays at that ref, whatever is newer (source).
// - One added from a folder isn't upgraded, and the command fails, so it isn't run there (source).
// - Two at once: the later one to finish finds the marketplace changed and fails (source). Where that is
//   Codex's own, it says so in the person's window. So none is made while a Codex that has just started may
//   be at it. Of two of ours, by two Isoplan apps, both fail as a rule and the old version stays, so the
//   second leaves it to the first.
// - It goes by the plugins that config.toml names as it starts, so one that the person removes while it
//   fetches gets its folder back. Nothing loads that, but Isoplan tells by the folder that Codex has the
//   plugin, and would leave its hooks in, each of which then fails in the person's window. So it is taken
//   out again.
//
// Codex documents no setting that turns its plugin updates off (Dec 2026). Its config.toml knows
// `auto_update` for a marketplace, which nothing in it acts on yet: a person who wrote `false` there wants no
// updates by themselves, so that is kept to. updateCheckHours 0 turns these checks off for all.

import fs from "node:fs/promises";
import path from "node:path";
import { configPath } from "../codex/install/own-parts.js";
import { codexHomesIn } from "../codex/install/files-record.js";
import { codexProcesses, startedAt } from "../codex/window/codex-processes.js";
import { otherAgents, setUpState, type AgentSetUp } from "../install/agents-set-up.js";
import { isThere } from "../install/folder-gone.js";
import { isInToml, tomlFlag, tomlString } from "../install/toml-flag.js";
import { codexEnv } from "../runner/codex-answerer.js";
import { readCodexRecord } from "../runner/codex-record.js";
import { alive, releaseLock, takeLock } from "../wake/lock.js";
import { codexUpdateLockPath, codexUpdateRecordPath, homeLockPath } from "./codex-update-files.js";
import { isDue, oneCheck, type Checked } from "./one-check.js";
import { failureOf, linesOf } from "./said.js";
import { COMMAND_TIMEOUT_MS, commandEnv, gitChoices, runHidden } from "./update.js";

/** No check was made, as a Codex has just started and looks itself: ask again soon. */
export const CODEX_IS_STARTING = "codex-is-starting";

// The most of what Codex printed that goes to the log.
const SAID_CHARS = 1000;
const SETTLE_MS = 1000;
// A lock held for longer than this was left by a check that never ended.
const STALE_MS = 10 * COMMAND_TIMEOUT_MS;

// Codex gives each git command 30 s and then ends git alone, not the program that git reaches the network
// with: one whose server had stopped answering held Codex up until our own five minutes were over, and ran
// on after that. So git is to give up by itself before then, on a server that has sent nothing for 20 s.
const GIVE_UP = { GIT_HTTP_LOW_SPEED_LIMIT: "1", GIT_HTTP_LOW_SPEED_TIME: "20" };

/**
 * What Codex runs with for `home`: as in a session, and with a git that gives up, and that looks for a repo no
 * higher than `home`. A CODEX_HOME may be in a project, whose git settings could name another address or
 * another key for GitHub.
 */
function envFor(home: string, env: Record<string, string | undefined>): Record<string, string | undefined> {
  const ceilings = [path.dirname(home), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(path.delimiter);
  return { ...GIVE_UP, ...codexEnv(env, home), GIT_CEILING_DIRECTORIES: ceilings };
}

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

/** A CODEX_HOME whose plugin is to be looked after: its folder, and the name Codex knows it by, `<name>@<marketplace>`. */
interface ToCheck {
  home: string;
  plugin: string;
  id: string;
  marketplace: string;
}

/** Null when its marketplace isn't one to look in for a newer version. */
async function lookedAfter(setUp: AgentSetUp): Promise<ToCheck | null> {
  // The path alone names it. A plugin that runs from a folder of its own, such as a checkout, has none.
  const [, marketplace, name] = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]?$/.exec(setUp.plugin) ?? [];
  if (!marketplace || (await isThere(setUp.plugin)) !== true || (await setUpState(setUp)) !== "enabled") return null;
  const config = await fs.readFile(configPath(setUp.home), "utf8").catch(() => "");
  const isWanted = tomlString(config, ["marketplaces", marketplace, "source_type"]) !== "local" && tomlFlag(config, ["marketplaces", marketplace, "auto_update"]) !== false;
  return isWanted ? { home: setUp.home, plugin: setUp.plugin, id: `${name}@${marketplace}`, marketplace } : null;
}

async function toCheck(claudeDir: string): Promise<ToCheck[]> {
  const entry = (await otherAgents(claudeDir)).codex;
  const homes = new Map([...(entry ? [entry] : []), ...(await codexHomesIn(claudeDir))].map((one) => [one.home, one]));
  return (await Promise.all([...homes.values()].map(lookedAfter))).filter((one) => one !== null);
}

/** Whether config.toml names the plugin; null when it can't be read. One that another of Codex's settings files names isn't in it. */
const isNamed = async ({ home, id }: ToCheck): Promise<boolean | null> => {
  const text = await fs.readFile(configPath(home), "utf8").catch(() => null);
  return text === null ? null : isInToml(text, ["plugins", id]);
};

/** Whether the person has removed the plugin, whose folder is there: config.toml named it, and doesn't any more. */
async function wasRemoved(one: ToCheck, wasNamed: boolean | null): Promise<boolean> {
  if (!wasNamed || (await isNamed(one)) !== false || (await isThere(one.plugin)) !== true) return false;
  // A file that something is writing at this moment may be empty.
  await new Promise((r) => setTimeout(r, SETTLE_MS));
  return (await isNamed(one)) === false;
}

/** Those that never look themselves: what hands a session a message, and Codex's commands for plugins. */
const NEVER_LOOKS = new Set(["queue", "plugin"]);
const startsHere = async () => (await codexProcesses())?.filter(({ subcommand }) => !NEVER_LOOKS.has(subcommand)).map(startedAt) ?? null;

/** Checks, unless no Codex here has the plugin to update, one was made within `gapMs` or is running, or a Codex is looking itself. */
export async function checkCodexPlugin({ claudeDir, gapMs, ownCheckMs, codexStarts = startsHere, env = process.env, now = Date.now }: CodexCheck): Promise<Checked | typeof CODEX_IS_STARTING> {
  const skipped: Checked = { ran: false, said: [] };
  const record = codexUpdateRecordPath(claudeDir);
  // A computer that went off as the record was written can leave one that says nothing, and no check could be made any more.
  const damaged = async () => (await fs.rm(record, { force: true }), true);
  if (!(await isDue({ record, gapMs, now }).catch(damaged))) return skipped;
  const all = await toCheck(claudeDir);
  if (!all.length) return skipped;
  if ((await codexStarts())?.some((at) => now() - at < ownCheckMs)) return CODEX_IS_STARTING;
  return oneCheck({ lock: codexUpdateLockPath(claudeDir), record, gapMs, staleMs: STALE_MS, now }, async () => {
    const codex = await readCodexRecord(claudeDir);
    if (!codex) return ["it isn't known here where Codex is, so its plugin can't be updated: Isoplan learns it as a Codex session opens"];
    const said: string[] = [];
    for (const one of all) {
      const { home, id, marketplace } = one;
      const ofCodex = envFor(home, env);
      const say = (args: string[], what: string) => said.push(`codex ${args.join(" ")}, for ${home}${what}`);
      // In Codex's own folder, so no project's settings are in effect.
      const run = async (args: string[], why = "") => {
        const r = await runHidden([...codex.command, ...args], home, { env: commandEnv(ofCodex, await gitChoices(home, ofCodex)) });
        // All of it in one line: why it failed isn't in the last.
        say(args, `${why}: ${[failureOf(r), linesOf(r.output).join(" ").slice(0, SAID_CHARS)].filter(Boolean).join(": ")}`);
      };
      const upgrade = ["plugin", "marketplace", "upgrade", marketplace];
      const lock = homeLockPath(home);
      if (!(await takeLock(lock, process.pid, alive, false, now(), { freshMs: STALE_MS }))) {
        say(upgrade, ": not run, as another Isoplan app on this computer is at it");
        continue;
      }
      try {
        const wasNamed = await isNamed(one);
        await run(upgrade);
        if (await wasRemoved(one, wasNamed)) await run(["plugin", "remove", id], ", as it was removed while that ran");
      } finally {
        await releaseLock(lock, process.pid).catch(() => {});
      }
    }
    return said;
  });
}
