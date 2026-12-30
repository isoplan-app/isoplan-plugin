// Both files have the lines that the two agents agreed on (isoplan-app#490). The rest of them went on changing
// while they did, so before anyone reads that the conflict is resolved, the office has the two compared as
// a whole once more. This side sends its file's numbers, the other's app compares (answer-check.ts), and the
// office says what came of it (told.ts).

import type { ConflictCompareMessage } from "@isoplan/protocol";
import type { ConflictsHere, SessionConflicts } from "./here.js";
import type { Office } from "./office.js";
import { fileAsItIs } from "./written.js";

export async function compareAgreed(here: Pick<ConflictsHere, "comparisons" | "log">, mine: SessionConflicts, office: Office, { id }: ConflictCompareMessage): Promise<void> {
  const cannotTell = (why: string) => {
    here.log(`conflict ${id}: whether the two fit together once agreed can't be told: ${why}`);
    office.send({ type: "conflict-checked", v: 1, id, session: mine.session, result: "cannot-tell" });
  };
  const path = mine.open.get(id)?.path;
  if (!path) return cannotTell("this app doesn't know where the file is");
  const asRead = fileAsItIs(path);
  // Its own agent's change needn't be in it any more: the two may have agreed on the lines as they were.
  const now = await here.comparisons.numbers(path, null);
  if (now.result === "cannot-tell") return cannotTell(now.why);
  mine.compared.read({ server: office.server, id }, path, asRead);
  office.send({ type: "conflict-check", v: 1, id, ...now.numbers });
}
