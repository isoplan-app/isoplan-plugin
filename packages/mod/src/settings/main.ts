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
import type { Project } from "@isoplan/protocol";
import { CLAUDE_CODE_WORDS, type AgentWords } from "../agent-words.js";
import { loadConfig, officesOf } from "../data-layer/config.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { accountOf, claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { pairingPath, pairingWriteLockPath } from "../data-layer/pairing.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeSettingsChange } from "../pipe/pipe.js";
import { approvedPath } from "../data-layer/approved.js";
import { checkOffice, commandPairing } from "../repos/repos.js";
import { lookAt, type ChangeDone, type OfficeLook, type SettingsChange } from "./office.js";
import { typedRepo } from "./typed-repo.js";

/** What the band is given to draw the menu from. */
export interface SettingsLook {
  /**
   * Each office server on this computer, in config.json's order; none without one. `takes`: the id
   * of this folder's repo it takes, null when it takes none of them, undefined when it couldn't say
   * (asked as /isoplan:repos asks, so every process of the machine sees a repo just added at once).
   */
  offices: { server: string; label: string; look: OfficeLook; takes?: string | null }[];
  /** This folder's repos, by the data layer's reading, and whether it is a folder above several. */
  projects: Pick<Project, "id" | "name">[];
  workspace: boolean;
  /** Whether the folder is in a git repo, or is a workspace of them: else its project is the folder itself. */
  inRepo: boolean;
}

export const RUNNER_UNREACHABLE_TEXT = "Couldn't reach Isoplan on this computer: try again in a moment.";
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

async function look(claudeDir: string, claudeJson: string, cwd: string, log: (text: string) => void): Promise<SettingsLook> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const userConfigPath = path.join(claudeDir, "isoplan", "config.json");
  // An office comes only from the person's own config.json, as for /isoplan:repos.
  const mine = (await fs.readFile(userConfigPath, "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null)) ?? {};
  if (!(Array.isArray(mine.servers) && mine.servers.length) && typeof mine.server !== "string") return { offices: [], projects: [], workspace: false, inRepo: false };
  const io = nodeIo();
  const config = await loadConfig(io, path.join(here, "..", "config.json"), userConfigPath);
  const account = await accountOf({ readText: (p) => fs.readFile(p, "utf8").catch(() => null), run: io.run }, claudeJson, os.homedir());
  const home = machineHomeIo(config.workspaceRepos, cachedRemoteNames(claudeDir));
  const [{ projects, workspace }, where, offices] = await Promise.all([
    candidatesOf(cwd, home),
    home.resolve(cwd),
    Promise.all(
      officesOf(config)
        .filter((office) => !office.plainRefused)
        .map(async (office) => {
          const pairing = commandPairing({ file: pairingPath(claudeDir), writeLock: pairingWriteLockPath(claudeDir), server: office.server, account: account.id, legacy: !!office.legacy }, log);
          const [look, listed] = await Promise.all([
            lookAt(office.server, pairing),
            checkOffice({ server: office.server, file: approvedPath(claudeDir, office.server), pairing, refreshMs: config.approvedRefreshMinutes * 60000, maxAgeMs: config.approvedMaxAgeMinutes * 60000, log }),
          ]);
          return { server: office.server, label: office.label, look, ...(listed.kind === "listed" && { listed: listed.repos }) };
        }),
    ),
  ]);
  return {
    offices: offices.map(({ listed, ...office }) => ({ ...office, ...(listed && { takes: projects.find((p) => listed.has(p.id.toLowerCase()))?.id ?? null }) })),
    projects: projects.map(({ id, name }) => ({ id, name })),
    workspace,
    inRepo: workspace || where !== null,
  };
}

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
  if (!request.change) return { text: JSON.stringify(await look(claude.dir, claude.json, cwd, log)), code: 0 };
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
