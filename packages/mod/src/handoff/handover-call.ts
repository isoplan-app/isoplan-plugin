// One call of a handover command: whose session it is for, where that session works, and in whose
// words it answers. The commands (prepare-handover.ts, hand-over.ts, take-here.ts) read everything
// they need of the session from here and nothing from the process they run in, so the script that
// runs inside one Claude Code session (claude-code-call.ts) and a process that serves any session
// (coding-agent-call.ts) run the same ones.

import path from "node:path";
import type { HelloMessage } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { AgentWords } from "../agent-words.js";
import { loadConfig, loadSettings, type Config } from "../data-layer/config.js";
import { nodeIo } from "../data-layer/io.js";
import { loadPatterns } from "../runner/scan.js";
import type { RunGit } from "./git.js";
import type { HowItIsCalled } from "./how-it-is-called.js";
import type { TakeSettings } from "./take.js";

export type Account = HelloMessage["account"];

export interface HandoverCall {
  /** The coding agent the session runs in. */
  source: Source;
  /** The session's bare id; null when the script runs outside a session, which stops it before an office is told anything. */
  session: string | null;
  /** The session's own folder, whatever folder its agent's shell is in. */
  folder: string;
  /** The absolute paths of the files the session's lead edited, newest first: a hand-over goes from the checkout they are in (worked-in.ts). */
  editedFiles(): Promise<readonly string[]>;
  /** Who the session's hello says it is, and who a take code is looked up for. */
  account(): Promise<Account>;
  /** Whose pairing this computer's is, whichever folder the session is in. */
  machineAccount(): Promise<Account>;
  /** Claude's config folder, whose isoplan/ holds this computer's settings, pairing and records, whatever the agent. */
  claudeDir: string;
  /** The folder with the defaults: config.json, runner.json, secret-patterns.json and prompts/. */
  modDir: string;
  /** What the coding agent calls things. */
  words: AgentWords;
  /** How its text says a command is called again. */
  called: HowItIsCalled;
  run: RunGit;
  /**
   * Whether the office takes this agent's sessions (runner/sources-offices-take.ts): false when it is
   * from before them, null when that isn't known now. Nothing is sent to it on either.
   */
  officeTakes(server: string): Promise<boolean | null>;
  /** Whether that isn't known because this computer isn't paired with the office, or not any more: trying again then helps nobody. */
  isUnpaired?(server: string): boolean;
  /** The session may hold a colleague's conversation, for all that is known now (multiplayer/forks.ts): it isn't handed over. */
  mayBeACopy?: boolean;
  /** The most bytes a take may answer with before the end of a long brief goes in a file instead (taken-text.ts); without it the brief is always whole. */
  longestText?: number;
}

const io = nodeIo();
const isoplanDir = (call: Pick<HandoverCall, "claudeDir">) => path.join(call.claudeDir, "isoplan");

export interface HandoverSettings extends TakeSettings {
  repoSearchDepth: number;
  /** The most bytes a take gives an agent whose tool answers are cut (HandoverCall.longestText). */
  takenTextMaxBytes: number;
  /** How long a take by a key pressed may keep the person waiting (take-by-key.ts). */
  takeByKeySeconds: number;
  /** How long a check for a conflict may take before it counts as one that couldn't tell (check-conflict.ts). */
  conflictCheckSeconds: number;
}

type Files = Pick<HandoverCall, "claudeDir" | "modDir">;

/** runner.json, the defaults with this computer's own over them. */
export const settingsOf = (call: Files): Promise<HandoverSettings> => loadSettings<HandoverSettings>(io, path.join(call.modDir, "runner.json"), path.join(isoplanDir(call), "runner.json"));

/** config.json, the same way. */
export const configOf = (call: Files): Promise<Config> => loadConfig(io, path.join(call.modDir, "config.json"), path.join(isoplanDir(call), "config.json"));

/** The secret patterns nothing that matches leaves this computer past (runner/scan.ts). */
export const patternsOf = (call: Files) => loadPatterns(path.join(call.modDir, "secret-patterns.json"), path.join(isoplanDir(call), "secret-patterns.json"), () => {});
