// The side whose change was there first (isoplan-app#490): the other's app asks whether git could merge the
// two, and this one compares its own file and answers. Neither its agent nor its person hears of it. It is
// the same for a session whose window is closed, by its computer's app.

import type { ConflictCheckedMessage, ConflictCheckPassedOnMessage } from "@isoplan/protocol";
import type { ConflictsHere } from "./here.js";
import { WRITE_MS } from "./here.js";
import type { SendToOffice } from "./messages.js";
import { seal } from "./seal.js";
import { written } from "./written.js";

export async function answerCheck({ comparisons, edited, patterns, log }: Pick<ConflictsHere, "comparisons" | "edited" | "patterns" | "log">, check: ConflictCheckPassedOnMessage, send: SendToOffice, writeMs = WRITE_MS): Promise<void> {
  const { id, session } = check;
  const answer = (result: ConflictCheckedMessage["result"], sealed?: string) => void send({ type: "conflict-checked", v: 1, id, session, result, ...(sealed !== undefined && { sealed }) });
  const cannotTell = (why: string) => {
    log(`conflict ${id}: the other side can't be told whether git would merge the two: ${why}`);
    answer("cannot-tell");
  };
  try {
    const mine = edited.find(session, check.agent, check.fileKey);
    if (!mine) return cannotTell("this app doesn't know where the file is");
    if (!(await written(mine.path, mine.at, { withinMs: writeMs, asHeard: mine.asHeard }))) return cannotTell("its own agent's change isn't in the file yet");
    const compared = await comparisons.compare(mine.path, check, mine.at);
    if (compared.result === "cannot-tell") return cannotTell(compared.why);
    if (compared.result !== "touches") return answer(compared.result);
    const secret = await comparisons.secretOf(mine.path);
    if (!secret) return cannotTell("the repo has no secret to seal with");
    const lines = seal(compared.lines, { id, by: session, round: 0, what: "lines" }, secret, await patterns(), compared.around);
    if ("why" in lines) return cannotTell(`its lines weren't sealed: ${lines.why} (${lines.detail})`);
    answer("touches", lines.sealed);
  } catch (err) {
    cannotTell(String((err as Error)?.message ?? err));
  }
}
