// What a person's profile counts of the sessions a real Codex kept in the test (src/usage/codex), all days together.

import { codexReader } from "../src/usage/codex/reader.js";
import type { CodexKit } from "./kit.js";

export async function profileCount({ computer }: CodexKit): Promise<{ started: number; subagents: number; conflicts: number }> {
  const read = codexReader({ homes: async () => [{ path: computer.codexHome }], home: computer.env.HOME!, claudeDir: computer.claudeDir });
  const { days } = await read({ now: new Date(), previous: undefined, outOfTime: () => false, log: () => {} });
  const all = { started: 0, subagents: 0, conflicts: 0 };
  for (const day of Object.values(days)) for (const key of ["started", "subagents", "conflicts"] as const) all[key] += day[key];
  return all;
}
