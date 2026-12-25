// Which offices this computer is set up for, and whether it is connected to each, for the sentence
// that says so (status.ts): /isoplan:connect's with no link, and $isoplan:connect's in Codex.

import fs from "node:fs/promises";
import os from "node:os";
import { officesOf, type Config } from "../data-layer/config.js";
import { accountOf, type Account } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { pairingEntry, pairingPath, readPairing } from "../data-layer/pairing.js";
import type { OfficeState } from "./status.js";

/** The account this computer pairs as. `claudeJson` is Claude Code's .claude.json, which need not be there. */
export const accountHere = (claudeJson: string): Promise<Account> => accountOf({ readText: (p) => fs.readFile(p, "utf8").catch(() => null), run: nodeIo().run }, claudeJson, os.homedir());

export async function officesHere(claudeDir: string, claudeJson: string, config: Config): Promise<OfficeState[]> {
  const [pairing, who] = await Promise.all([readPairing(pairingPath(claudeDir)), accountHere(claudeJson)]);
  return officesOf(config).map((o) => ({ label: o.label, server: o.server, connected: !!pairingEntry(pairing, o.server, who.id)?.credential }));
}
