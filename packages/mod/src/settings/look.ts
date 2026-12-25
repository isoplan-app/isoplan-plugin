// What the settings menu is drawn from (isoplan-app#513): each office on this computer, who this
// computer's person is there and what an admin may change, and the repos of the session's folder. Claude
// Code's band has dist/settings.js read it (main.ts); a menu inside another agent reads it itself.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Project } from "@isoplan/protocol";
import { approvedPath } from "../data-layer/approved.js";
import { officesOf, type Config } from "../data-layer/config.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { accountOf } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { pairingPath, pairingWriteLockPath } from "../data-layer/pairing.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { checkOffice, commandPairing } from "../repos/repos.js";
import { lookAt, type OfficeLook } from "./office.js";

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

export interface LookOptions {
  claudeDir: string;
  /** Claude Code's own `.claude.json`, which may name this computer's person. */
  claudeJson: string;
  /** The session's folder. */
  cwd: string;
  /** config.json, with the person's own changes. */
  config: () => Promise<Config>;
  log: (text: string) => void;
}

export async function readSettingsLook({ claudeDir, claudeJson, cwd, config: readConfig, log }: LookOptions): Promise<SettingsLook> {
  const userConfigPath = path.join(claudeDir, "isoplan", "config.json");
  // An office comes only from the person's own config.json, as for /isoplan:repos.
  const mine = (await fs.readFile(userConfigPath, "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null)) ?? {};
  if (!(Array.isArray(mine.servers) && mine.servers.length) && typeof mine.server !== "string") return { offices: [], projects: [], workspace: false, inRepo: false };
  const io = nodeIo();
  const config = await readConfig();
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
