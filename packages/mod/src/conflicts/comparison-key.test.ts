// The secret two computers make through an office that passes everything on (isoplan-app#490): the same for
// both, worked out here from the protocol's own words, and what an office that isn't honest can do with it.

import { expect, test } from "vitest";
import { ConflictKeyProofSchema, ConflictPublicKeySchema, conflictExchangeInfo, conflictKeyProofText } from "@isoplan/protocol";
import { createComparisonKey, isProved, keyProof } from "./comparison-key.js";

const REPO = "5e".repeat(32);
const ID = "cf-01";

test("each side makes the same secret from its own private key and the other's public one, and a new one for each comparison", () => {
  const [kims, sams, again] = [createComparisonKey(), createComparisonKey(), createComparisonKey()];
  const secret = kims.secretWith(sams.publicKey, ID, "asks");
  expect(secret).toMatch(/^[0-9a-f]{64}$/);
  expect(sams.secretWith(kims.publicKey, ID, "answers")).toBe(secret);
  for (const key of [kims, sams]) expect(ConflictPublicKeySchema.safeParse(key.publicKey).success).toBe(true);
  const others = [kims.secretWith(sams.publicKey, "cf-02", "asks"), kims.secretWith(sams.publicKey, ID, "answers"), again.secretWith(sams.publicKey, ID, "asks"), kims.secretWith(again.publicKey, ID, "asks")];
  expect(new Set([secret, ...others]).size).toBe(5);
});

// Another plugin may come to be written from the protocol's words alone. This follows them, with nothing of comparison-key.ts.
test("it is made as the protocol says", async () => {
  const { subtle } = globalThis.crypto;
  const encode = (text: string) => new TextEncoder().encode(text);
  const ours = createComparisonKey();
  const theirs = (await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const theirPublic = Buffer.from(await subtle.exportKey("raw", theirs.publicKey)).toString("base64");
  const shared = await subtle.deriveBits({ name: "X25519", public: await subtle.importKey("raw", new Uint8Array(Buffer.from(ours.publicKey, "base64")), { name: "X25519" }, true, []) }, theirs.privateKey, 256);
  const made = await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: encode(ID), info: encode(conflictExchangeInfo({ asks: ours.publicKey, answers: theirPublic })) }, await subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]), 256);
  expect(ours.secretWith(theirPublic, ID, "asks")).toBe(Buffer.from(made).toString("hex"));

  const key = { id: ID, by: "kims", publicKey: ours.publicKey, answers: null };
  const mac = await subtle.sign("HMAC", await subtle.importKey("raw", encode(REPO), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), encode(conflictKeyProofText(key)));
  expect(keyProof(REPO, key)).toBe(Buffer.from(mac).toString("hex"));
  expect(ConflictKeyProofSchema.safeParse(keyProof(REPO, key)).success).toBe(true);
});

test("a public key that would give everybody the same secret gives none, and neither does one that is no key", () => {
  const point = (first: number) => Buffer.from([first, ...Array<number>(31).fill(0)]).toString("base64");
  for (const key of [point(0), point(1), "", "AAAA", "not base64 at all"]) expect(createComparisonKey().secretWith(key, ID, "asks")).toBeNull();
});

test("a proof is good for its own key, conflict, side and comparison, in its own repo", () => {
  const [asks, answers, offices] = [createComparisonKey(), createComparisonKey(), createComparisonKey()].map((k) => k.publicKey) as [string, string, string];
  const sams = { id: ID, by: "sams", publicKey: answers, answers: asks };
  const proof = keyProof(REPO, sams);
  expect(isProved(proof, REPO, sams)).toBe(true);
  // The office's own key in its place; one kept from another conflict, or an earlier comparison; the other side's; a check's.
  for (const other of [{ publicKey: offices }, { id: "cf-02" }, { answers: offices }, { by: "kims" }, { answers: null }]) expect(isProved(proof, REPO, { ...sams, ...other })).toBe(false);
  expect(isProved(proof, "5f".repeat(32), sams)).toBe(false);
  for (const wrong of ["", "00", "zz".repeat(32), "0".repeat(64)]) expect(isProved(wrong, REPO, sams)).toBe(false);
});
