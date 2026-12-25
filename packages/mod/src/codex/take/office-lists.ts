// The offices' lists of repos, read again just before a take where this computer's copy is too old to go
// by. Isoplan's app keeps the copies fresh for the sessions it reports, and a Codex session is reported
// only from its first prompt on: so in one just opened, with nothing else running, a take would be refused
// for a list nobody had read for a while.

import { approvedPath, cachedRepos, createApproved } from "../../data-layer/approved.js";
import { officesOf } from "../../data-layer/config.js";
import { pairingPath, pairingWriteLockPath } from "../../data-layer/pairing.js";
import { configOf, type HandoverCall } from "../../handoff/handover-call.js";
import { commandPairing } from "../../repos/repos.js";

/** Never fails: an office that can't be asked leaves its copy as it is, and the take says so. */
export async function readOldLists(call: HandoverCall, log: (text: string) => void): Promise<void> {
  const { claudeDir } = call;
  const config = await configOf(call);
  const [refreshMs, maxAgeMs] = [config.approvedRefreshMinutes * 60000, config.approvedMaxAgeMinutes * 60000];
  await Promise.all(
    officesOf(config).map(async ({ server, plainRefused, legacy }) => {
      const file = approvedPath(claudeDir, server);
      if (plainRefused || (await cachedRepos(file, server, maxAgeMs))) return;
      const account = (await call.machineAccount()).id;
      const pairing = commandPairing({ file: pairingPath(claudeDir), writeLock: pairingWriteLockPath(claudeDir), server, account, legacy: !!legacy }, log);
      await createApproved({ server, file, pairing, refreshMs, maxAgeMs, log }).refresh();
    }),
  ).catch((err: unknown) => log(`the offices' lists couldn't be read before a take: ${String((err as Error)?.message ?? err)}`));
}
