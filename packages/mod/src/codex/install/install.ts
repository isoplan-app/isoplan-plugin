// Putting Isoplan in place from inside Codex: this computer's part (the app that reports its sessions, the
// isoplan:// links), and Codex's own, its hooks and footer (own-parts.ts), once an office is connected.
// Called once in each session's server and each subagent's, soon after Codex has started it, so several
// may be at it at the same time: whatever writes takes its turn under the install's lock, and does
// nothing where another has been.

import { officesOf } from "../../data-layer/config.js";
import { codexSetUp } from "../../install/agents-set-up.js";
import { appComputer, startMachineFor, systemPlaces, type MachineStarted, type OtherMachineStart } from "../../install/machine-start.js";
import { openAppOutsideCaller, startOutsideCaller } from "../../runner/start-outside-caller.js";
import { isNewEnough, OLDEST_CODEX, type CodexClient } from "../mcp/codex-client.js";
import type { CodexParts } from "../parts.js";
import type { Shown } from "../thread/shown.js";
import { recordRunningCodex } from "./find-codex.js";
import { hasGit, NO_GIT } from "./git-here.js";
import { hasOurHooks, putOwnPartsIn, recordCodex } from "./own-parts.js";

/** What it tells of this computer (thread/shown.ts). Of the hooks only that this Codex opened without them: whether the person has let ones that were there run is asked of Codex (footer/hooks-approval.ts). */
export type Installed = Pick<Shown, "codexTooOld"> & { hooks: "missing" | "not-approved" };

/** What it works with of a session's server; the one that only starts (start/main.ts) has no more. */
export type InstallParts = Pick<CodexParts, "claudeDir" | "codexHome" | "plugin" | "config" | "log">;

export interface Install {
  codex: CodexClient;
  /** Says what it found, whenever that changes: every session's footer is drawn from it. */
  found(part: Partial<Installed>): void;
  /** For tests: the computer's part, and which program this Codex is. */
  startMachine?: (start: OtherMachineStart) => MachineStarted;
  findCodex?: typeof recordRunningCodex;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Puts in place what is missing or older. It settles once Isoplan's app may be started, which waits for it. */
export async function installFromCodex(parts: InstallParts, install: Install): Promise<void> {
  const { claudeDir, codexHome, plugin, log } = parts;
  const { codex, found, startMachine = startMachineFor } = install;
  if (!isNewEnough(codex)) {
    log(`nothing was put in place: Isoplan needs Codex ${OLDEST_CODEX} or newer, and this is ${codex.version ?? "one that doesn't say its version"}`);
    return found({ codexTooOld: codex.version ?? "unknown" });
  }
  const setUp = codexSetUp(codexHome, plugin.root);
  const { started } = startMachine({ agent: "codex", claudeDir, setUp, root: plugin.root, spawn: startOutsideCaller, open: openAppOutsideCaller, log, ...systemPlaces(), app: appComputer() });
  void inCodex(parts, install).catch((err: unknown) => log(`Isoplan's own part in Codex couldn't be put in place: ${String((err as Error)?.stack ?? err)}`));
  await started;
}

// Codex's own part: at once where an office is connected, else as soon as one is.
async function inCodex(parts: InstallParts, { codex, found, findCodex = recordRunningCodex }: Install): Promise<void> {
  const { claudeDir, codexHome, plugin, config, log } = parts;
  const setUp = codexSetUp(codexHome, plugin.root);
  // Looked at first: once an office is connected, the program that connects puts them in too.
  const hadHooks = await hasOurHooks(codexHome);
  if (!(await hasGit())) log(NO_GIT);
  if (!(await findCodex(claudeDir, codexHome, codex.version))) log("couldn't tell which program this Codex is, so nothing can be asked of it while its sessions are quiet");
  await recordCodex(claudeDir, setUp, codex.version);

  const isConnected = async () => officesOf(await config()).length > 0;
  const wasConnected = await isConnected().catch(() => false);
  if (!wasConnected && !hadHooks) found({ hooks: "missing" });
  while (!(await isConnected().catch(() => false))) await wait(await config().then((c) => c.runnerRetrySeconds * 1000, () => 2000));

  const { changes, problems, hasHooks, isNew } = await putOwnPartsIn(claudeDir, setUp);
  for (const text of [...changes, ...problems]) log(text);
  if (!hasHooks) return found({ hooks: "missing" });
  // Codex has read its hooks as it opened, and asks about new ones only then.
  if (isNew || (!wasConnected && !hadHooks)) found({ hooks: "not-approved" });
}
