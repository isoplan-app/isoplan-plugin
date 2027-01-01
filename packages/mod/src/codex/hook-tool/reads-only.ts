// A colleague's session in a multiplayer session (isoplan-app#530) is there to read the owner's code and
// run it, not to change it: this refuses its agent, and its subagents, the usual ways to change it. Those
// are Codex's edits (`apply_patch`) and the shell commands that Claude Code's sessions are refused too
// (hooks/multiplayer-why-refused.ts, which says what isn't checked), and here a program that is left open,
// since what is typed into it with `write_stdin` comes to no hook (open-shell.ts).
//
// Whether a session is a colleague's is read from this computer's own record of them
// (multiplayer/colleague-sessions.ts) at each call: so it holds with Isoplan's app away, once the
// multiplayer session has ended, and when Codex opens the session again. A copy of one is recorded by the
// app as it starts; with the app away, its own file says whose copy it is (interface/origin.ts). What an
// office says of the session counts too, which comes a moment before the record of one that joined here.
//
// No other session is ever refused. While the record can't be read, only the sessions known from before,
// or from the app, are taken for a colleague's: any other goes on, and is looked up again at its next call.
//
// Codex shows the person the whole refusal as well, so it is worded for both.

import os from "node:os";
import type { AgentEvent, ForkedFrom } from "../../data-layer/agent-events/event.js";
import { PATCH_TOOL } from "../../data-layer/agent-events/tool-files.js";
import { hasHereDocument } from "../../data-layer/agent-events/which-shell.js";
import type { Config } from "../../data-layer/config.js";
import { isAbsolute } from "../../data-layer/git.js";
import { whyRefused, type Folders } from "../../hooks/multiplayer-why-refused.js";
import { colleagueSessionsPath, createColleagueSessions, type ColleagueSessions } from "../../multiplayer/colleague-sessions.js";
import { endedHere } from "../ended-here.js";
import type { OriginOf } from "../interface/origin.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { opensToType } from "./open-shell.js";

type PreToolUse = Extract<AgentEvent, { event: "PreToolUse" }>;

/** Why the call isn't run, for the agent and the person both; null when it may run. Never fails. */
export type ReadsOnly = (thread: Thread, event: PreToolUse) => Promise<string | null>;

export interface ReadsOnlyOptions {
  claudeDir: string;
  config(): Promise<Pick<Config, "shellTools">>;
  originOf: OriginOf;
  /** Codex's file of a session by its id (interface/transcript-of.ts). */
  transcriptOf(session: string): Promise<string | null>;
  machine?: Folders & { platform: NodeJS.Platform };
  log(text: string): void;
}

/** The refusal. `isLive`: its multiplayer session is going on, so the owner hears what it says it would change. */
const refusal = (owner: string, why: string, isLive: boolean) =>
  `Isoplan: not run, since this session is there to read ${owner}'s work, not to change it: ${why}. ` +
  `The agent here can ${isLive ? "say what it would change instead, and " : ""}try something out in the system's temporary folder, with a shell command.` +
  (isLive ? "" : " For changes of their own, the person here opens a new Codex session.");

/** The same, unless the person here ended it, or gave up on joining it. */
const partGoingOn = (shown: Shown) => {
  const part = livePart(shown);
  return part && endedHere(shown, part.id) === null ? part : undefined;
};
/** What an office says of the multiplayer session that this one is a colleague's in, until it ends. */
const livePart = ({ multiplayer }: Shown) => [...multiplayer.values()].flat().find(({ role, state }) => role === "colleague" && state !== "ended");

const thisComputer = (): Folders & { platform: NodeJS.Platform } => ({
  platform: process.platform,
  home: os.homedir(),
  temporary: [...new Set([os.tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP])].filter((folder): folder is string => !!folder && isAbsolute(folder)),
});

export function readsOnly({ claudeDir, config, originOf, transcriptOf, machine = thisComputer(), log }: ReadsOnlyOptions): ReadsOnly {
  /** The owner whose work a session looks at, for each this process knew to be a colleague's. */
  const known = new Map<string, string>();
  const origins = new Map<string, Promise<ForkedFrom | null>>();

  /** What the session was made from. Asked again at the next call while that isn't all known. */
  function copiedFrom({ session, thread, data }: PreToolUse): Promise<ForkedFrom | null> {
    let origin = origins.get(session);
    if (!origin) {
      const transcript = thread === session ? Promise.resolve(data.transcript_path) : transcriptOf(session);
      origins.set(session, (origin = transcript.then((file) => originOf(session, { transcript: file, saysFork: false }))));
      void origin.then((from) => from && !from.isAll && origins.delete(session)).catch(() => origins.delete(session));
    }
    return origin;
  }

  async function ownerOf(event: PreToolUse): Promise<string | null> {
    const { session } = event;
    // Made again each time, since each reads its file once.
    const record: ColleagueSessions = createColleagueSessions({ file: colleagueSessionsPath(claudeDir), onlyReads: true, log });
    const own = record.get(session);
    // Almost every computer has none.
    const owner = own?.owner ?? (record.any() ? ((await copiedFrom(event))?.sessions.map((from) => record.get(from)).find(Boolean)?.owner ?? null) : null);
    if (owner !== null) known.set(session, owner);
    return owner;
  }

  async function why({ data }: PreToolUse): Promise<string | null> {
    if (data.tool_name === PATCH_TOOL) return `the ${PATCH_TOOL} tool changes files`;
    if (!(await config()).shellTools.includes(data.tool_name)) return null;
    const command = (data.tool_input as { command?: unknown } | null)?.command;
    if (typeof command !== "string") return null;
    const windows = machine.platform === "win32";
    // Codex says `Bash` for PowerShell too.
    return whyRefused(command, data.cwd, { home: machine.home, temporary: machine.temporary, windows, powershell: windows && !hasHereDocument(command), alsoRefused: opensToType });
  }

  return async ({ shown }, event) => {
    const failed = (what: string) => (err: unknown) => (log(`${what} failed: ${String((err as Error)?.stack ?? err)}`), undefined);
    const owner = (await ownerOf(event).catch(failed("the look-up of a colleague's session"))) ?? known.get(event.session) ?? shown.colleagueOf ?? partGoingOn(shown)?.other ?? null;
    if (owner === null) return null;
    const reason = await why(event).catch(failed("the check of a colleague's command"));
    if (reason === null) return null;
    return refusal(owner, reason ?? "Isoplan's check of what it would change failed", livePart(shown) !== undefined);
  };
}
