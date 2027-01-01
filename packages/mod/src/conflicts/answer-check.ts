// The side whose change was there first (isoplan-app#490): the other's app asks whether git could merge the
// two, and this one compares its own file and answers. Neither its agent nor its person hears of it. It is
// the same for a session whose window is closed, by its computer's app; and once the two agents have agreed,
// about the whole of their files (compare-agreed.ts).
//
// A check comes twice. First with the other app's public key alone, which is answered with one of this
// app's: from then on the two have a secret of their own (comparison-key.ts). Then with that side's file in
// numbers, which that secret opens. An app that has started again in between can't open them, and answers with
// a key again, so the other side begins anew.

import type { ConflictCheckedMessage, ConflictCheckPassedOnMessage } from "@isoplan/protocol";
import { createComparisonKey, isProved, keyProof } from "./comparison-key.js";
import type { Exchange } from "./conflict-keys.js";
import { secretInExchange } from "./hashes.js";
import { READ_AGAIN, WRITE_MS, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { Office } from "./office.js";
import { openNumbers, seal } from "./seal.js";
import { fileAsItIs, isTheSame, written } from "./written.js";

export async function answerCheck({ comparisons, edited, keys, patterns, log }: Pick<ConflictsHere, "comparisons" | "edited" | "keys" | "patterns" | "log">, { open, compared }: Pick<SessionConflicts, "open" | "compared">, { server, send }: Pick<Office, "server" | "send">, check: ConflictCheckPassedOnMessage, writeMs = WRITE_MS): Promise<void> {
  const { id, session, agreed, publicKey, by, numbers } = check;
  const its = { server, session, id };
  const answer = (result: ConflictCheckedMessage["result"], more?: Pick<ConflictCheckedMessage, "publicKey" | "proof" | "sealed" | "version" | "exchange">) => void send({ type: "conflict-checked", v: 1, id, session, answers: publicKey, result, ...more });
  const cannotTell = (why: string) => {
    log(`conflict ${id}: the other side can't be told whether git would merge the two: ${why}`);
    answer("cannot-tell");
  };
  try {
    const mine = agreed ? null : edited.find(session, check.agent, check.fileKey);
    const path = mine?.path ?? (agreed && open.get(id)?.path);
    if (!path) return cannotTell("this app doesn't know where the file is");
    const repos = await comparisons.secretOf(path);
    if (!repos) return cannotTell("the repo's first commit can't be read in this clone");
    if (by === session || !isProved(check.proof, repos, { id, by, publicKey, answers: null })) return cannotTell("the other side's key doesn't come from a clone of this repo");
    const secret = numbers && keys.secret(its, numbers.exchange);
    if (!numbers || !secret) {
      const exchange = keys.begunBy(its, publicKey) ?? begin();
      if (!exchange) return cannotTell("the other side's key isn't one");
      return answer("key", { publicKey: exchange.name, proof: keyProof(repos, { id, by: session, publicKey: exchange.name, answers: publicKey }) });
    }
    const theirs = openNumbers(numbers.sealed, { id, by }, secretInExchange(secret, repos));
    if (!theirs) return cannotTell("the other side's numbers can't be opened here");
    if (mine && !(await written(path, mine.at, { withinMs: writeMs, asHeard: mine.asHeard }))) return cannotTell("its own agent's change isn't in the file yet");
    for (let again = 0; again <= READ_AGAIN; again++) {
      const asRead = fileAsItIs(path);
      const found = await comparisons.under(secret).compare(path, theirs, mine && mine.at);
      if (!isTheSame(fileAsItIs(path), asRead)) continue;
      compared.read({ server, id }, path, asRead);
      if (found.result === "cannot-tell") return cannotTell(found.why);
      if (found.result !== "touches") return answer(found.result);
      const lines = seal(found.lines, { id, by: session, round: 0, what: "lines" }, found.secret, await patterns(), found.around);
      if ("why" in lines) return cannotTell(`its lines weren't sealed: ${lines.why} (${lines.detail})`);
      compared.forget(id);
      // Kept before the other side has the lines: what its agent makes of them comes in this exchange. Of two that had agreed, the next note begins another conflict.
      if (!agreed) await keys.keep(its, numbers.exchange, check.waitHours);
      return answer("touches", { sealed: lines.sealed, version: found.lines.version, exchange: numbers.exchange });
    }
    cannotTell("its file goes on changing");
  } catch (err) {
    cannotTell(String((err as Error)?.message ?? err));
  }

  /** This side's half, which makes the exchange. */
  function begin(): Exchange | null {
    const own = createComparisonKey();
    const secret = own.secretWith(publicKey, id, "answers");
    if (!secret) return null;
    const exchange = { name: own.publicKey, secret };
    keys.made(its, publicKey, exchange);
    return exchange;
  }
}
