// The settings menu's script (isoplan-app#513), which the hooks module runs for the band:
//
//   node dist/settings.js --session <id> --cwd <folder>        prints the look, as JSON (SettingsLook)
//   ... with { server, key, change } as JSON on stdin          a change, through the runner: prints { text, failed?, link? }
//   ... with { repo } as JSON on stdin                         a typed repo as a project: prints { project } or { error }
//
// The look asks each office in config.json, as this machine's person, who they are there, and an
// admin's offices and people (office.ts), and names this folder's repos, worked out as the data
// layer does (data-layer/home.ts), so the band can mark the repo and offer to add it; nothing of the
// repo is sent. Anyone may run it. A change goes to the runner over its pipe, which makes it only
// with the key it gave the session's hooks module (pipe/server.ts): run by the agent, with no key,
// it is refused, and it exits 2 then, as on any failure. What goes wrong is written to
// <claude dir>/isoplan/logs/settings.log.

import fs from "node:fs/promises";
import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CLAUDE_CODE_WORDS, type AgentWords } from "../agent-words.js";
import { loadConfig } from "../data-layer/config.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeSettingsChange } from "../pipe/pipe.js";
import { readSettingsLook } from "./look.js";
import type { ChangeDone, SettingsChange } from "./office.js";
import { typedRepo } from "./typed-repo.js";
import { RUNNER_UNREACHABLE_TEXT } from "./unreachable-text.js";

export type { SettingsLook } from "./look.js";
export { RUNNER_UNREACHABLE_TEXT } from "./unreachable-text.js";

/** An Isoplan app too old to take a change from the band. */
const runnerTooOldText = (words: AgentWords) => `Isoplan on this computer needs updating before settings change here: ${words.reload}, or change them on the floor.`;
export const RUNNER_TOO_OLD_TEXT = runnerTooOldText(CLAUDE_CODE_WORDS);

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};

/** Sends a change to the runner for `session`, with the band's `key`; `words` are its coding agent's. */
export async function sendChange(claudeDir: string, session: string, request: { server: string; key: string; change: SettingsChange }, words = CLAUDE_CODE_WORDS): Promise<ChangeDone> {
  const info = await readPipeInfo(claudeDir);
  if (!info) return { text: RUNNER_UNREACHABLE_TEXT, failed: true };
  let said: ChangeDone | null = null;
  const socket = await openPipe(info, (value) => {
    const answer = value as Partial<PipeAnswer>;
    if (answer?.type === "answer" && typeof answer.text === "string") said = { text: answer.text, ...(answer.failed && { failed: true as const }), ...(typeof answer.link === "string" && { link: answer.link }) };
  });
  if (!socket) return { text: RUNNER_UNREACHABLE_TEXT, failed: true };
  await new Promise<void>((resolve) => {
    socket.on("close", () => resolve());
    writeLine(socket, { type: "settings-change", v: 1, token: info.token, session, ...request } satisfies PipeSettingsChange);
  });
  // An older runner closes a connection whose message it doesn't know, without an answer.
  return said ?? { text: runnerTooOldText(words), failed: true };
}

const configOf = (claudeDir: string) => loadConfig(nodeIo(), path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config.json"), path.join(claudeDir, "isoplan", "config.json"));

/** What the script prints, and its exit code: 2 when a change wasn't made. */
export async function runSettings(argv: string[], stdin: string, claude = claudePaths(process.env, os.homedir())): Promise<{ text: string; code: 0 | 2 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  if (!session || !cwd) return { text: "usage: settings.js --session <id> --cwd <folder>, with a change as JSON on stdin", code: 2 };
  const logFile = path.join(claude.dir, "isoplan", "logs", "settings.log");
  const log = (text: string) => void fs.mkdir(path.dirname(logFile), { recursive: true }).then(() => fs.appendFile(logFile, `${new Date().toISOString()} ${text}\n`)).catch(() => {});
  let request: Partial<{ server: string; key: string; change: SettingsChange; repo: string }> = {};
  try {
    request = stdin.trim() ? JSON.parse(stdin) : {};
  } catch {
    return { text: JSON.stringify({ text: "What came on stdin wasn't JSON.", failed: true }), code: 2 };
  }
  if (typeof request.repo === "string") return { text: JSON.stringify(await typedRepo(request.repo, { names: cachedRemoteNames(claude.dir) })), code: 0 };
  if (!request.change) return { text: JSON.stringify(await readSettingsLook({ claudeDir: claude.dir, claudeJson: claude.json, cwd, config: () => configOf(claude.dir), log })), code: 0 };
  if (typeof request.server !== "string") return { text: JSON.stringify({ text: "A change names its office's server.", failed: true }), code: 2 };
  const done = await sendChange(claude.dir, session, { server: request.server, key: typeof request.key === "string" ? request.key : "", change: request.change }).catch(
    (err: unknown): ChangeDone => (log(`a change couldn't be sent: ${String((err as Error)?.message ?? err)}`), { text: RUNNER_UNREACHABLE_TEXT, failed: true }),
  );
  return { text: JSON.stringify(done), code: done.failed ? 2 : 0 };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// Run as dist/settings.js, it prints; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const { text, code } = await runSettings(process.argv.slice(2), await readStdin());
  process.stdout.write(text + "\n");
  process.exit(code);
}
