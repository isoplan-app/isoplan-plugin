// The groundwork's handover commands and conflict check run for a session of Codex's
// (handoff/coding-agent-call.ts), both from the model's tools and from a take in the prompt's hook
// (take/). What they need to know of the session is with Isoplan's app: its folder, the files its lead
// changed, and which offices take Codex sessions. So without the app nothing is done, and the person or
// their agent is told so in words of ours: what the pipe itself would say names Isoplan's parts.

import fs from "node:fs/promises";
import path from "node:path";
import { CODEX_WORDS } from "../../agent-words.js";
import { notConnectedSentence } from "../../connect/not-connected.js";
import { officesOf } from "../../data-layer/config.js";
import { codingAgentCall } from "../../handoff/coding-agent-call.js";
import type { HandoverCall } from "../../handoff/handover-call.js";
import { runnerAppDir } from "../../install/runner-copy.js";
import type { ToolAnswer, ToolCall } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";
import { aboutSession } from "../runner-link/about-session.js";

export interface OfSession {
  session: string;
  /** The session's folder as this process knows it, for when the app was told of none yet. */
  folder: string | null;
  /** The person gave up on it. */
  signal: AbortSignal;
}

export type SessionCall =
  | { call: HandoverCall; /** The session has had a turn; true too when that isn't known. */ hasTurns: boolean }
  /** Why nothing can be done now, and what to do about it. */
  | { not: string };

type SessionCallParts = Pick<CodexParts, "claudeDir" | "plugin" | "config" | "askApp">;

/** The app has just started, or the session has: it is asked again this often, for this long. */
const AGAIN_MS = 500;
const APP_TAKES_SESSION_MS = 8000;

const NOT_REACHED = `Isoplan isn't answering on this computer, so nothing was sent or changed. Try again in a moment; if it stays so, ${CODEX_WORDS.installRunner}.`;
export const NO_SESSION = "Codex didn't say which session this is, so nothing was done.";
const NO_FOLDER = "Isoplan doesn't know yet which folder this session is in, so nothing was sent or changed. Try again in a moment.";

export async function callForSession(parts: SessionCallParts, { session, folder: knownFolder, signal }: OfSession, takesMs = APP_TAKES_SESSION_MS): Promise<SessionCall> {
  if (!officesOf(await parts.config()).length) return { not: notConnectedSentence(CODEX_WORDS) };
  let about = await aboutSession(parts.askApp, session);
  for (const until = Date.now() + takesMs; !about && Date.now() < until && !signal.aborted; about = await aboutSession(parts.askApp, session)) await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  if (!about) return { not: NOT_REACHED };
  const folder = about.folder ?? knownFolder;
  if (!folder) return { not: NO_FOLDER };
  const { officesTake, officesUnpaired, editedFiles, hasTurns, mayBeACopy } = about;
  return { call: await codingAgentCall({ source: "codex", session, folder, editedFiles, modDir: await defaultsDir(parts), officeTakes: async (server) => officesTake[server] ?? null, isUnpaired: (server) => !!officesUnpaired?.includes(server), mayBeACopy }), hasTurns };
}

/** A model's tool that works in its session: `work` with the session's call, or why there is none. A subagent's works in its lead's. */
export async function inSession(parts: CodexParts, { thread, session, signal }: Pick<ToolCall, "thread" | "session" | "signal">, work: (call: HandoverCall) => Promise<ToolAnswer>): Promise<ToolAnswer> {
  if (!session) return { text: NO_SESSION, failed: true };
  const made = await callForSession(parts, { session, folder: thread === null ? null : parts.threads.of(thread).folder, signal });
  return "not" in made ? { text: made.not, failed: true } : work(made.call);
}

/** The folder with the defaults and the prompts: the plugin's, or the app's copy once Codex has updated the plugin and taken this version's folder away. */
const defaultsDir = async ({ plugin, claudeDir }: SessionCallParts): Promise<string> =>
  (await fs.access(path.join(plugin.root, "runner.json")).then(
    () => true,
    () => false,
  ))
    ? plugin.root
    : runnerAppDir(claudeDir);
