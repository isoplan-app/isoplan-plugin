// Codex's part of connecting this computer to an office, for the program that does it (src/connect/main.ts):
// no Codex need be open then, so what it knows of this one is what its last session recorded.

import { otherAgents } from "../../install/agents-set-up.js";
import { readCodexRecord } from "../../runner/codex-record.js";
import { whatIs } from "../footer/hooks-approval.js";
import { createListHooks } from "../footer/list-hooks.js";
import { putOwnPartsIn } from "./own-parts.js";

// It is a new Codex, on a computer that may be busy: the person is about to be asked something, so it isn't waited for long.
const ANSWER_MS = 15000;

/** Puts Isoplan's hooks and footer in Codex's files; says what it did, and what it couldn't. */
export async function putInAsConnected(claudeDir: string): Promise<string[]> {
  const setUp = (await otherAgents(claudeDir)).codex;
  if (!setUp) return [];
  const { changes, problems } = await putOwnPartsIn(claudeDir, setUp);
  return [...changes, ...problems];
}

/** Whether the person has let Isoplan's hooks run in Codex already, so nothing is left for them to do. */
export async function isCodexReady(claudeDir: string): Promise<boolean> {
  const [setUp, codex] = [(await otherAgents(claudeDir)).codex, await readCodexRecord(claudeDir)];
  if (!setUp || codex?.home !== setUp.home) return false;
  const hooks = await createListHooks({ command: async () => codex.command, codexHome: codex.home, timeoutMs: ANSWER_MS, log: () => {} })(codex.home);
  return hooks !== null && whatIs(hooks) === "approved";
}
