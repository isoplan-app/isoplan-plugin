// Asks every office on this computer now whether it takes the repo of a session's folder (repos.ts), for
// /isoplan:repos's script (main.ts), and for the same command inside another coding agent.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLAUDE_CODE_WORDS } from "../agent-words.js";
import { approvedPath } from "../data-layer/approved.js";
import { officesOf, type Config } from "../data-layer/config.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { accountOf } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { pairingPath, pairingWriteLockPath } from "../data-layer/pairing.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { checkOffice, commandPairing, sentence } from "./repos.js";

export interface CheckHereOptions {
  claudeDir: string;
  /** Claude Code's own `.claude.json`, which may name this computer's person. */
  claudeJson: string;
  /** The session's folder. */
  folder: string;
  /** config.json, with the person's own changes. */
  config: () => Promise<Config>;
  log: (text: string) => void;
  /** Its coding agent's. */
  words?: typeof CLAUDE_CODE_WORDS;
}

/** A sentence for each office; null when this computer is connected to none. */
export async function checkReposHere({ claudeDir, claudeJson, folder, config: readConfig, log, words = CLAUDE_CODE_WORDS }: CheckHereOptions): Promise<string[] | null> {
  // An office comes only from the person's own config.json (Connect Claude Code adds it to `servers`); the plugin's default names none of theirs.
  const mine = (await fs.readFile(path.join(claudeDir, "isoplan", "config.json"), "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null)) ?? {};
  if (!(Array.isArray(mine.servers) && mine.servers.length) && typeof mine.server !== "string") return null;
  const io = nodeIo();
  const config = await readConfig();
  // The pairing is the machine's, whichever folder the session is in.
  const account = await accountOf({ readText: (p) => fs.readFile(p, "utf8").catch(() => null), run: io.run }, claudeJson, os.homedir());
  const { projects, workspace } = await candidatesOf(folder, machineHomeIo(config.workspaceRepos, cachedRemoteNames(claudeDir)));
  return Promise.all(
    officesOf(config).map(async (office) => {
      const answer = office.plainRefused
        ? ({ kind: "plain" } as const)
        : await checkOffice({
            server: office.server,
            file: approvedPath(claudeDir, office.server),
            pairing: commandPairing({ file: pairingPath(claudeDir), writeLock: pairingWriteLockPath(claudeDir), server: office.server, account: account.id, legacy: !!office.legacy }, log),
            refreshMs: config.approvedRefreshMinutes * 60000,
            maxAgeMs: config.approvedMaxAgeMinutes * 60000,
            log,
          });
      return sentence(office.label, answer, projects, workspace, office.server, words);
    }),
  );
}
