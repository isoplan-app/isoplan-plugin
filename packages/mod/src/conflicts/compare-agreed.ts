// Both files have the lines that the two agents agreed on (isoplan-app#490). The rest of them went on changing
// while they did, so before anyone reads that the conflict is resolved, the office has the two compared as
// a whole once more. This side asks, with a new key (begin-exchange.ts), the other's app compares
// (answer-check.ts), and the office says what came of it (told.ts), or asks again when nothing did.

import type { ConflictCompareMessage } from "@isoplan/protocol";
import { beginExchange } from "./begin-exchange.js";
import { whose, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { Office } from "./office.js";
import { isUnderWay } from "./open-conflicts.js";
import { fileAsItIs } from "./written.js";

export async function compareAgreed(here: Pick<ConflictsHere, "comparisons" | "keys" | "log">, mine: SessionConflicts, office: Office, { id }: ConflictCompareMessage): Promise<void> {
  const cannotTell = (why: string) => {
    here.log(`conflict ${id}: whether the two fit together once agreed can't be told: ${why}`);
    office.send({ type: "conflict-checked", v: 1, id, session: mine.session, result: "cannot-tell" });
  };
  const about = { server: office.server, id };
  // What the office told before this is taken in first. What it tells while the other side makes its key doesn't wait.
  const path = await mine.open.inTurn(id, async () => mine.open.get(id)?.path);
  if (!path) return cannotTell("this app doesn't know where the file is");
  const began = await beginExchange(here, office, whose(mine, about), path);
  if (began.result === "answered") return;
  if (began.result === "cannot-tell") return cannotTell(began.why);
  const asRead = fileAsItIs(path);
  // Its own agent's change needn't be in it any more: the two may have agreed on the lines as they were.
  const now = await here.comparisons.under(began.secret).numbers(path, null);
  if (now.result === "cannot-tell") return cannotTell(now.why);
  // Told meanwhile that it is over, as when the other side answered what was asked before.
  if (!isUnderWay(mine.open.get(id))) return;
  mine.compared.read(about, path, asRead);
  office.send(began.withNumbers(now.numbers));
}
