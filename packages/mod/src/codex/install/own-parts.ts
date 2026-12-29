// What Isoplan has in Codex's own files, put in and taken out: its hooks in <CODEX_HOME>/hooks.json, and
// its footer in config.toml. Both files are the person's, Codex's and other tools' as well, so each is
// changed only where Isoplan's own part is (hooks-text.ts, footer-text.ts), only when something has to
// change, and with the file as it was before that beside it (`….before-isoplan`).
//
// Both go in only once this computer is connected to an office: until then Isoplan has nothing to say in
// a session, and Codex would ask the person about hooks they have no use for yet. Never by a Codex that
// is too old for them, since one from before 0.148 throws away a hooks.json with such an entry, other
// tools' hooks and all.
//
// They come out as Codex no longer has the plugin, or has it turned off, since Codex then has no MCP
// server to call and says so in the person's window at every one of them. Codex runs nothing of a
// plugin's at that moment, so it is Isoplan's app that notices (src/runner/uninstalled-plugins.ts).
//
// Kept free of zod, since wake.mjs takes them out as well.

import fs from "node:fs/promises";
import path from "node:path";
import { hasPlugin, otherAgents, recordAgent, setUpState, withItsDrive, type AgentSetUp } from "../../install/agents-set-up.js";
import { changeFile, type KeptBeside } from "../../install/change-file.js";
import { isThere } from "../../install/folder-gone.js";
import { underInstallLock } from "../../install/install-lock.js";
import { readPersonsFile } from "../../install/quiet-file.js";
import { clearLeftCopies } from "../../install/whole-file.js";
import { isNewEnough } from "../mcp/codex-client.js";
import { codexHomesIn, readCodexFiles, recordCodexFiles, type CodexFiles } from "./files-record.js";
import { footerIn, withFooter, withoutFooter } from "./footer-text.js";
import { isBare, ourPlaces, withOurHooks, withoutOurHooks } from "./hooks-text.js";

export const hooksPath = (home: string): string => path.join(home, "hooks.json");
export const configPath = (home: string): string => path.join(home, "config.toml");
const backupOf = (file: string) => `${file}.before-isoplan`;
const kept = (file: string, hasOurs: (text: string) => boolean): KeptBeside => ({ file: backupOf(file), hasOurs });

// Codex writes its settings whole too, from what it read a moment earlier, so as it opens it may write over a footer just put in.
const LOOK_AGAIN_MS = 1000;
const GONE_RECHECK_MS = 5000;

export interface OwnPartsPut {
  /** What was changed, for Isoplan's log. */
  changes: string[];
  /** What couldn't be, as sentences for the person. */
  problems: string[];
  /** The hooks are there as they are to be. */
  hasHooks: boolean;
  /** They were put in or changed now, so Codex asks the person about them the next time it opens. */
  isNew: boolean;
}

// What Isoplan's part looks like in a file that can't be read as what it is.
const OUR_HOOKS = /"server"\s*:\s*"isoplan"/;
const OUR_FOOTER = /status_line_provider[^[]{0,200}["']isoplan["']/;

/** Whether a file that couldn't be read, or changed, may have Isoplan's part in it: told from its bytes, in whatever it is written. */
async function mayHold(file: string, ours: RegExp): Promise<boolean> {
  try {
    // In UTF-16 each character of these is one byte beside an empty one.
    return ours.test((await fs.readFile(file)).toString("latin1").replaceAll("\0", ""));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

const said = (err: unknown) => String((err as Error)?.message ?? err);

/** Notes which Codex runs here, for whoever puts the parts in when none is open (src/connect). */
export async function recordCodex(claudeDir: string, setUp: AgentSetUp, codex: string | null): Promise<void> {
  const { home, plugin } = setUp;
  const known = (await readCodexFiles(claudeDir))[home];
  if (known?.plugin === plugin && known.codex === codex && known.otherDrive === (await withItsDrive(claudeDir, setUp)).otherDrive) return;
  await underInstallLock(claudeDir, async () => {
    const { otherDrive: _, ...was } = (await readCodexFiles(claudeDir))[home] ?? {};
    const { otherDrive } = await withItsDrive(claudeDir, setUp);
    await recordCodexFiles(claudeDir, home, { ...was, plugin, codex, ...(otherDrive && { otherDrive }) });
  });
}

/**
 * Puts Isoplan's hooks and footer in this Codex's files, where they aren't as they are to be; it has to be
 * connected to an office. Nothing for a Codex that is too old, or that hasn't the plugin, or has it off, or
 * whose folder isn't there now: made anew it would be one without the plugin.
 * A file that can't be changed is left as it is, and `problems` says what the person can do.
 */
export async function putOwnPartsIn(claudeDir: string, setUp: AgentSetUp, { lookAgainMs = LOOK_AGAIN_MS } = {}): Promise<OwnPartsPut> {
  const { home } = setUp;
  const put: OwnPartsPut = { changes: [], problems: [], hasHooks: false, isNew: false };
  const mayBe = async () => isNewEnough({ version: (await readCodexFiles(claudeDir))[home]?.codex ?? null }) && (await isThere(home)) === true && (await setUpState(setUp)) === "enabled";
  if (!(await mayBe())) return put;

  // Nearly always there is nothing to do, and then nobody waits for anybody.
  const hooks = await readPersonsFile(hooksPath(home)).then((text) => ({ text, wanted: withOurHooks(text) })).catch(() => null);
  if (hooks && hooks.text === hooks.wanted && (await readCodexFiles(claudeDir))[home]?.isFooterSettled) return { ...put, hasHooks: true };

  const putFooter = () =>
    underInstallLock(claudeDir, async () => {
      const known = (await readCodexFiles(claudeDir))[home];
      if (!known) return false;
      let isTableNew = false as boolean;
      const isChanged = await changeFile(
        configPath(home),
        (text) => {
          if (footerIn(text ?? "") !== "none") return text;
          const added = withFooter(text ?? "");
          isTableNew = added.isTableNew;
          return added.text;
        },
        kept(configPath(home), (text) => footerIn(text) === "isoplan"),
      );
      await recordCodexFiles(claudeDir, home, { ...known, isFooterSettled: true, ...(isTableNew && { madeTuiTable: true }) });
      return isChanged;
    });

  await underInstallLock(claudeDir, async () => {
    if (!(await mayBe())) return;
    let isMade = false as boolean;
    try {
      put.isNew = await changeFile(hooksPath(home), (text) => ((isMade = text === null), withOurHooks(text)), kept(hooksPath(home), (text) => ourPlaces(text).length > 0));
      put.hasHooks = true;
      if (put.isNew) put.changes.push(`put Isoplan's hooks in ${hooksPath(home)}`);
      if (put.isNew && isMade) await recordCodexFiles(claudeDir, home, { ...(await readCodexFiles(claudeDir))[home]!, madeHooksFile: true });
    } catch (err) {
      put.problems.push(`Isoplan couldn't add its hooks to ${hooksPath(home)} (${said(err)}), so it hears nothing of your Codex sessions. Put that file right, then close Codex and open it again.`);
    }
  });
  try {
    // Also where the hooks couldn't go in: the footer is then what can say so.
    if ((await readCodexFiles(claudeDir))[home]?.isFooterSettled) return put;
    if (await putFooter()) {
      put.changes.push(`put Isoplan's footer in ${configPath(home)}`);
      await new Promise((r) => setTimeout(r, lookAgainMs));
      if (await putFooter()) put.changes.push(`put Isoplan's footer in ${configPath(home)} again, which another program had written over`);
    }
  } catch (err) {
    put.problems.push(`Isoplan couldn't turn on its footer in ${configPath(home)} (${said(err)}).`);
  }
  return put;
}

/**
 * Takes Isoplan's hooks and footer out of one Codex's files, and says what it changed. Throws when one
 * that has them can't be read or written, with that one as it was and the other without them.
 * `isBackSoon`: the plugin is only turned off, so what was settled about the footer stays known.
 */
export async function takeOwnPartsOut(claudeDir: string, home: string, { isBackSoon = false } = {}): Promise<string[]> {
  return underInstallLock(claudeDir, async () => {
    const changes: string[] = [];
    const problems: string[] = [];
    const known = (await readCodexFiles(claudeDir))[home];
    const takeOut = async (file: string, what: string, ours: RegExp, change: (text: string) => string | null) => {
      try {
        // One without a word of Isoplan's isn't read any further: it needn't even be one Codex can read.
        if (await changeFile(file, (text) => (text?.includes("isoplan") ? change(text) : text))) changes.push(`took Isoplan's ${what} out of ${file}`);
      } catch (err) {
        // Nor does one nobody can read keep the rest in, unless Isoplan's part is what would stay in it.
        if (await mayHold(file, ours)) return void problems.push(`couldn't take Isoplan's ${what} out of ${file}: ${said(err)}`);
      }
      await fs.rm(backupOf(file), { force: true });
      // Only Isoplan writes that one, in the turn this has now.
      await clearLeftCopies(backupOf(file), 0);
    };
    await takeOut(hooksPath(home), "hooks", OUR_HOOKS, (text) => {
      const without = withoutOurHooks(text);
      return known?.madeHooksFile && without !== text && isBare(without) ? null : without;
    });
    let isFooterOurs = false as boolean;
    await takeOut(configPath(home), "footer", OUR_FOOTER, (text) => {
      isFooterOurs = footerIn(text) === "isoplan";
      return withoutFooter(text, known?.madeTuiTable ?? false);
    });
    if (problems.length) {
      // The footer is out, and may go in again; what is left is asked for again with the next removal.
      if (known && isFooterOurs) await recordCodexFiles(claudeDir, home, { ...known, isFooterSettled: false, madeTuiTable: false });
      throw new Error(problems.join("; "));
    }
    const { plugin, otherDrive, codex, isFooterSettled } = known ?? {};
    const left: CodexFiles | null = isBackSoon && plugin ? { plugin, ...(otherDrive && { otherDrive }), codex: codex ?? null, ...(isFooterSettled && !isFooterOurs && { isFooterSettled }) } : null;
    if (known) await recordCodexFiles(claudeDir, home, left);
    return changes;
  });
}

// The parts of each of `homes` out; one that can't be had out keeps none of the others in, and is thrown about in the end.
async function takeOutOfEach(claudeDir: string, homes: Iterable<string>, options?: { isBackSoon: boolean }): Promise<string[]> {
  const changes: string[] = [];
  const problems: string[] = [];
  for (const home of homes) await takeOwnPartsOut(claudeDir, home, options).then((out) => changes.push(...out), (err: unknown) => problems.push(said(err)));
  if (problems.length) throw new Error(problems.join("; "));
  return changes;
}

/** For uninstall.ts, as Codex no longer has the plugin: out of the files of each CODEX_HOME that hasn't. */
export const codexOwnParts =
  (claudeDir: string) =>
  async (setUp: AgentSetUp): Promise<string[]> => {
    const homes = new Set([setUp.home]);
    for (const one of await codexHomesIn(claudeDir)) if (!(await hasPlugin(one))) homes.add(one.home);
    return takeOutOfEach(claudeDir, homes);
  };

/** Whether Isoplan's hooks are there as they are to be, so a Codex that opens now has them. */
export const hasOurHooks = async (home: string): Promise<boolean> => {
  const text = await readPersonsFile(hooksPath(home)).catch(() => null);
  try {
    return text !== null && withOurHooks(text) === text;
  } catch {
    return false;
  }
};

/** Whether either file has something of Isoplan's in it; one that can't be read has nothing that Codex would run. */
export const hasOwnParts = async (home: string): Promise<boolean> => {
  const [hooks, config] = await Promise.all([hooksPath(home), configPath(home)].map((file) => readPersonsFile(file).catch(() => null)));
  try {
    return ourPlaces(hooks ?? "").length > 0 || footerIn(config ?? "") === "isoplan";
  } catch {
    return false;
  }
};

/** Takes them out of the files of each Codex that has the plugin turned off; they go in again as it is turned on and opened. */
export async function takeOutWhereOff(claudeDir: string): Promise<string[]> {
  const off: string[] = [];
  for (const one of await codexHomesIn(claudeDir)) if ((await setUpState(one)) === "disabled" && (await hasOwnParts(one.home))) off.push(one.home);
  return takeOutOfEach(claudeDir, off, { isBackSoon: true });
}

/**
 * Takes them out of the files of each CODEX_HOME that no longer has the plugin, while another here still
 * does: what they share stays then, and is recorded as the other's. With none left it is the uninstall's
 * to do (uninstall.ts). As that does, it looks twice, `recheckMs` apart: an update has the plugin's folder
 * gone for a moment.
 */
export async function takeOutWhereGone(claudeDir: string, recheckMs = GONE_RECHECK_MS): Promise<string[]> {
  const look = async () => {
    const entry = (await otherAgents(claudeDir)).codex;
    const homes = new Map([...(entry ? [entry] : []), ...(await codexHomesIn(claudeDir))].map((one) => [one.home, one]));
    const has: AgentSetUp[] = [];
    const gone: string[] = [];
    for (const one of homes.values()) if (await hasPlugin(one)) has.push(one);
      else gone.push(one.home);
    return has.length ? { entry, has, gone } : { entry, has, gone: [] };
  };
  const before = (await look()).gone;
  if (!before.length) return [];
  await new Promise((r) => setTimeout(r, recheckMs));
  const { entry, has, gone } = await look();
  const still = gone.filter((home) => before.includes(home));
  if (entry && still.includes(entry.home)) await underInstallLock(claudeDir, () => recordAgent(claudeDir, "codex", has[0]!));
  return takeOutOfEach(claudeDir, still);
}
