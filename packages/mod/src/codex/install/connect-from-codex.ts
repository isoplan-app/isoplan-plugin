// Connecting this computer to an office, or to its person's own Isoplan profile (isoplan-app#531), from a
// Codex session: `$isoplan:connect` (connect-command.ts), and the model's connect_office tool, the only way
// before the hooks are in place, which a profile alone never needs. It does what
// /isoplan:connect does in Claude Code (src/connect/main.ts): the same program is started with the link,
// the person confirms in the window it opens on their computer, and how that ended is read from its log.
//
// With no link it is the one answer to "why does nothing happen here": whether this Codex is new enough, the
// computer connected, and Isoplan's hooks let run. The commands that Isoplan carries out itself only reach
// the model when one of those is missing, and their texts have it call this (codex/skill-texts/shared).
//
// The program is the copy beside Isoplan's app, since Codex may have removed the plugin's own folder. It is
// started where the end of this session doesn't end it, so an answer given late still counts, and the
// link goes with its environment, never on a command line that other programs can read.

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CODEX_WORDS } from "../../agent-words.js";
import { connectLockPath } from "../../connect/connect.js";
import { parseLink } from "../../connect/link.js";
import { officesHere } from "../../connect/offices-here.js";
import { isProfileLink, parseProfileLink } from "../../connect/profile-link.js";
import { notAProfileLink, profileResultIn, profileResultOf } from "../../connect/profile-status.js";
import { resultOf, resultSentence, statusSentence, waitFor, type OfficeState } from "../../connect/status.js";
import { connectWords } from "../../connect/words.js";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { agentsToName, codexSetUp } from "../../install/agents-set-up.js";
import { connectScriptPath } from "../../install/runner-copy.js";
import { managedDir, pluginDirsOf, pluginsDir } from "../../install/state.js";
import { startOutsideCaller } from "../../runner/start-outside-caller.js";
import { alive, lockHolder } from "../../wake/lock.js";
import { OLDEST_CODEX } from "../mcp/codex-client.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { hooksInCodex } from "./as-connected.js";
import { hasGit, NO_GIT } from "./git-here.js";
import { putOwnPartsIn } from "./own-parts.js";
import { profileOffer } from "./profile-offer.js";

// How long the program has to start and take its lock before it is taken to have failed.
const STARTS_MS = 30000;

const GUIDE = `The steps are at ${CODEX_WORDS.connectGuideUrl}.`;
const HOOK_IS_OFF = "One of Isoplan's hooks is turned off in Codex, so Isoplan doesn't get all of a session: turn it on in /hooks.";
const OPENED_BEFORE = `This session was open before Isoplan's hooks could run in it: ${CODEX_WORDS.reload}.`;

export interface ConnectFromCodex {
  /** The isoplan://connect or isoplan://profile link, null to say which offices this computer is connected to. */
  link: string | null;
  /** The session it is asked in. */
  thread: Thread;
  /** The model asked, and reads the answer: it is told of a link to pair this computer, and never given one. */
  isForModel?: boolean;
  /** The person pressed Esc: nothing more is waited for. What they were asked in the window stays open. */
  signal: AbortSignal;
  /** For tests. */
  start?: (args: string[], cwd: string, env: Record<string, string>) => Promise<unknown>;
  isGitHere?: () => Promise<boolean>;
  hooks?: typeof hooksInCodex;
}

/** An office that ended this computer's pairing, and how to have it back. `url`: the link that does it, which comes a moment later than that. */
function pairAgainSentence(label: string, url: string | undefined, isForModel: boolean): string {
  const ended = `This computer's pairing with ${label} has ended.`;
  if (isForModel) return `${ended} Isoplan shows your person a link to pair it again, under the prompt or with their next one.`;
  // On a line of its own, as Codex breaks an address in two where a line ends.
  return url ? `${ended} Open this link and approve it in the browser to pair it again:\n${url}` : `${ended} Isoplan shows a link to pair it again, under the prompt or with your next one.`;
}

/** Connects this computer, or says how it is connected: a sentence or two for the person. */
export async function connectFromCodex(parts: CodexParts, { link, thread, isForModel = false, signal, start = startOutsideCaller, isGitHere = hasGit, hooks = hooksInCodex }: ConnectFromCodex): Promise<string> {
  const { claudeDir, codexHome, plugin, config } = parts;
  if (thread.shown.codexTooOld) return `Isoplan needs Codex ${OLDEST_CODEX} or newer, and this is ${thread.shown.codexTooOld}: update Codex, then open it again.`;
  const isProfile = link !== null && isProfileLink(link);
  // A profile's sessions are counted without git.
  if (!isProfile && !(await isGitHere())) return NO_GIT;

  const place = { claudeDir, plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
  // This session's hooks say best whether the person let them run: only then has it had one.
  const words = connectWords(await agentsToName(place), thread.shown.hooks === "approved" ? ["codex"] : []);
  const putHooksIn = async () => (await putOwnPartsIn(claudeDir, codexSetUp(codexHome, plugin.root))).problems;

  const leftToDo = async (): Promise<string> => {
    // One came in this session, so they run; else Codex says whether they will in the next.
    if (thread.shown.hooks === "approved") return "";
    const is = await hooks(claudeDir);
    if (is === "turned-off") return HOOK_IS_OFF;
    return is === "approved" ? OPENED_BEFORE : words.stillToDo.trim();
  };

  if (!link) {
    const offices = await officesHere(claudeDir, claudePaths(process.env, os.homedir()).json, await config());
    if (!offices.length) return [statusSentence(offices, words), GUIDE, await profileOffer(parts)].filter(Boolean).join(" ");
    const hasEnded = ({ server }: OfficeState) => {
      const line = thread.shown.offices.get(server);
      return line?.state === "pairing" && line.ended === true;
    };
    const ended = offices.filter(hasEnded).map(({ label, server }) => pairAgainSentence(label, thread.shown.pairings.get(server)?.url, isForModel));
    const others = offices.filter((o) => !hasEnded(o));
    const isConnected = others.some((o) => o.connected);
    // Not connected "yet" is said only where it never was.
    if (!isConnected) return ended.join("\n") || statusSentence(others, words);
    const problems = await putHooksIn();
    return [[statusSentence(others, words), await leftToDo(), ...problems].filter(Boolean).join(" "), ...ended].join("\n");
  }
  const profile = isProfile ? parseProfileLink(link) : null;
  if (typeof profile === "string") return notAProfileLink(profile);
  const parsed = profile ? null : parseLink(link);
  if (typeof parsed === "string") return `Not connected, because ${parsed}; press ${words.connectButton} on the Isoplan page to try again.`;
  const script = connectScriptPath(claudeDir);
  if (!(await fs.stat(script).catch(() => null))) return "Isoplan isn't set up on this computer yet: close Codex, open it again, then try once more.";

  const run = randomBytes(8).toString("hex");
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  await start([script], claudeDir, { ...env, ISOPLAN_CONNECT_URL: link, ISOPLAN_CONNECT_RUN: run });
  const startedAt = Date.now();
  let isOpen = true;
  const logFile = path.join(claudeDir, "isoplan", "logs", "connect.log");
  const read = async () => {
    const holder = await lockHolder(connectLockPath(claudeDir));
    isOpen = Date.now() - startedAt < STARTS_MS || (holder !== null && alive(holder));
    return fs.readFile(logFile, "utf8").catch(() => "");
  };
  const stopped = new Promise<null>((resolve) => (signal.aborted ? resolve(null) : signal.addEventListener("abort", () => resolve(null), { once: true })));
  const ended = <R>(find: (log: string) => R | null, died: R) => Promise.race([waitFor(read, find, died, { alive: () => isOpen && !signal.aborted }), stopped]);
  if (!parsed) return profileResultIn(words, await ended((log) => profileResultOf(log, run), "died"));
  const result = await ended((log) => resultOf(log, run), { kind: "died" });
  const said = resultSentence(result, parsed.host, words);
  return result?.kind === "connected" ? [said, ...(await putHooksIn())].join(" ") : said;
}
