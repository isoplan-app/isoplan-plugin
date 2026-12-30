// The side whose change was there first (isoplan-app#490): the other's app asks whether git could merge the
// two, and this one compares its own file and answers. Neither its agent nor its person hears of it. It is
// the same for a session whose window is closed, by its computer's app; and once the two agents have agreed,
// about the whole of their files (compare-agreed.ts).

import type { ConflictCheckedMessage, ConflictCheckPassedOnMessage } from "@isoplan/protocol";
import { READ_AGAIN, WRITE_MS, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { Office } from "./office.js";
import { seal } from "./seal.js";
import { fileAsItIs, isTheSame, written } from "./written.js";

export async function answerCheck({ comparisons, edited, patterns, log }: Pick<ConflictsHere, "comparisons" | "edited" | "patterns" | "log">, { open, compared }: Pick<SessionConflicts, "open" | "compared">, { server, send }: Pick<Office, "server" | "send">, check: ConflictCheckPassedOnMessage, writeMs = WRITE_MS): Promise<void> {
  const { id, session, agreed } = check;
  const answer = (result: ConflictCheckedMessage["result"], lines?: { sealed: string; version: string }) => void send({ type: "conflict-checked", v: 1, id, session, result, ...lines });
  const cannotTell = (why: string) => {
    log(`conflict ${id}: the other side can't be told whether git would merge the two: ${why}`);
    answer("cannot-tell");
  };
  try {
    const mine = agreed ? null : edited.find(session, check.agent, check.fileKey);
    const path = mine?.path ?? (agreed && open.get(id)?.path);
    if (!path) return cannotTell("this app doesn't know where the file is");
    if (mine && !(await written(path, mine.at, { withinMs: writeMs, asHeard: mine.asHeard }))) return cannotTell("its own agent's change isn't in the file yet");
    for (let again = 0; again <= READ_AGAIN; again++) {
      const asRead = fileAsItIs(path);
      const found = await comparisons.compare(path, check, mine && mine.at);
      if (!isTheSame(fileAsItIs(path), asRead)) continue;
      compared.read({ server, id }, path, asRead);
      if (found.result === "cannot-tell") return cannotTell(found.why);
      if (found.result !== "touches") return answer(found.result);
      const lines = seal(found.lines, { id, by: session, round: 0, what: "lines" }, found.secret, await patterns(), found.around);
      if ("why" in lines) return cannotTell(`its lines weren't sealed: ${lines.why} (${lines.detail})`);
      compared.forget(id);
      return answer("touches", { sealed: lines.sealed, version: found.lines.version });
    }
    cannotTell("its file goes on changing");
  } catch (err) {
    cannotTell(String((err as Error)?.message ?? err));
  }
}
