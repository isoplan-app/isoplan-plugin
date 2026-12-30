// The key of one comparison of a file (isoplan-app#490). Two computers' Isoplan apps make a secret between
// them that the office never has, though every message between them goes through it: each makes an X25519
// pair and sends its public key, and each gets the same secret from its own private key and the other's public
// one. The definitions are the protocol's (conflictExchangeInfo, ConflictKeyProofSchema).
//
// A pair is for one comparison. Its private key is never written down and never leaves this file, and is
// let go of with the pair. So whoever keeps every message, and later gets the repo or this computer's files,
// can't make the secret again: what this computer does keep, and for how long, is in conflict-keys.ts.
//
// WHAT THE PROOF IS FOR: the office passes the public keys on, so it could put its own in their place and
// sit between the two. A key comes with a hash made from the repo's secret (repo-secret.ts), so only
// somebody with the repo can make one that is taken.

import { createHmac, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, timingSafeEqual } from "node:crypto";
import { conflictExchangeInfo, conflictKeyProofText } from "@isoplan/protocol";

/** What comes before the 32 bytes of an X25519 public key in DER. */
const DER = Buffer.from("302a300506032b656e032100", "hex");

export interface ComparisonKey {
  /** As a message has it: base64. */
  publicKey: string;
  /** The secret of the exchange with the app that sent the public key `theirs`; null when that isn't one. `side`: whether this app asked for the comparison, or answered. */
  secretWith(theirs: string, id: string, side: "asks" | "answers"): string | null;
}

export function createComparisonKey(): ComparisonKey {
  const pair = generateKeyPairSync("x25519");
  const publicKey = pair.publicKey.export({ format: "der", type: "spki" }).subarray(DER.length).toString("base64");
  return {
    publicKey,
    secretWith(theirs, id, side) {
      try {
        const shared = diffieHellman({ privateKey: pair.privateKey, publicKey: createPublicKey({ key: Buffer.concat([DER, Buffer.from(theirs, "base64")]), format: "der", type: "spki" }) });
        const info = conflictExchangeInfo(side === "asks" ? { asks: publicKey, answers: theirs } : { asks: theirs, answers: publicKey });
        return Buffer.from(hkdfSync("sha256", shared, id, info, 32)).toString("hex");
      } catch {
        // One of the few keys that give everybody the same secret, or no key at all.
        return null;
      }
    },
  };
}

type Proved = Parameters<typeof conflictKeyProofText>[0];

/** The proof of a public key, with the secret of the repo that the file is in. */
export const keyProof = (reposSecret: string, key: Proved): string => createHmac("sha256", reposSecret).update(conflictKeyProofText(key)).digest("hex");

/** Whether `proof` was made by a computer with a clone of the repo, for this conflict, side and comparison. */
export function isProved(proof: string, reposSecret: string, key: Proved): boolean {
  const [said, made] = [proof, keyProof(reposSecret, key)].map((text) => Buffer.from(text, "hex")) as [Buffer, Buffer];
  return said.length === made.length && timingSafeEqual(said, made);
}
