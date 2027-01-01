// The first half of a comparison, for the side that asks (isoplan-app#490): the two apps' public keys, and from
// them the secret that the rest is sealed with (comparison-key.ts). Only then does this side say anything of
// its file. A comparison that is started over begins here again, with a new key.

import type { ConflictCheckedMessage, ConflictCheckMessage, ConflictNumbers } from "@isoplan/protocol";
import type { CannotTell } from "./cant-tell.js";
import { createComparisonKey, isProved, keyProof } from "./comparison-key.js";
import { secretInExchange } from "./hashes.js";
import type { ConflictsHere } from "./here.js";
import type { Office } from "./office.js";
import type { Whose } from "./kept-conflicts.js";
import { sealNumbers } from "./seal.js";

export interface Began {
  result: "began";
  /** The exchange's name and its secret. */
  exchange: string;
  secret: string;
  /** The check again, with this side's file in numbers. */
  withNumbers(numbers: ConflictNumbers): ConflictCheckMessage;
}

/** `answered`: there was another answer than a key, or, when it is null, nothing is waited for any more. */
export async function beginExchange({ comparisons, keys }: Pick<ConflictsHere, "comparisons" | "keys">, office: Office, whose: Whose, path: string): Promise<Began | CannotTell | { result: "answered"; answer: ConflictCheckedMessage | null }> {
  const { id, session } = whose;
  const cannotTell = (why: string): CannotTell => ({ result: "cannot-tell", why });
  const repos = await comparisons.secretOf(path);
  if (!repos) return cannotTell("the repo's first commit can't be read in this clone");
  const own = createComparisonKey();
  const { publicKey } = own;
  const check: ConflictCheckMessage = { type: "conflict-check", v: 1, id, publicKey, proof: keyProof(repos, { id, by: session, publicKey, answers: null }) };
  const answer = await office.check(check);
  if (answer?.result !== "key") return { result: "answered", answer };
  const theirs = answer.publicKey!;
  if (answer.session === session || !isProved(answer.proof!, repos, { id, by: answer.session, publicKey: theirs, answers: publicKey })) return cannotTell("the other side's key doesn't come from a clone of this repo");
  const secret = own.secretWith(theirs, id, "asks");
  if (!secret) return cannotTell("the other side's key isn't one");
  keys.made(whose, publicKey, { name: theirs, secret });
  return {
    result: "began",
    exchange: theirs,
    secret,
    withNumbers: (numbers) => ({ ...check, numbers: { exchange: theirs, sealed: sealNumbers(numbers, { id, by: session }, secretInExchange(secret, repos)) } }),
  };
}
