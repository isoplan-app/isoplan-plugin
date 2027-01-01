// What one side of a conflict seals, the other's computer opens, and nothing else can (isoplan-app#490).

import path from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { ConflictSealedSchema, conflictSealedWith, MAX_CONFLICT_UNSEALED_BYTES, type ConflictLines, type ConflictProposal } from "@isoplan/protocol";
import { modDir } from "../data-layer/fixture.js";
import { loadPatterns, UNREADABLE, type Pattern } from "../runner/scan.js";
import { open, seal, type NotSealed, type SealedAs, type Unsealed } from "./seal.js";

const REPO = "5e".repeat(32);
const LINES: ConflictLines = { version: "0a".repeat(16), places: [{ from: 9, count: 1, lines: "const total = sum * 1.2; // café\r\n" }] };
const PROPOSAL: ConflictProposal = { ...LINES, title: "Cart total", summary: "The total now has VAT and the discount.", severity: "medium", why: "Your discount goes off first, as the invoice does it." };
const AS: SealedAs<"lines"> = { id: "cf-01", by: "sams-session", round: 0, what: "lines" };

let patterns: Pattern[];
beforeAll(async () => {
  patterns = (await loadPatterns(path.join(modDir, "secret-patterns.json"), path.join(modDir, "no-such-file"), () => {}))!;
});
const sealed = <W extends keyof Unsealed>(content: Unsealed[W], as: SealedAs<W>, secret = REPO) => {
  const made = seal(content, as, secret, patterns);
  if (!("sealed" in made)) throw new Error(`${made.why}: ${made.detail}`);
  return made.sealed;
};

test("what is sealed opens as it was, and is of the protocol's shape", () => {
  const texts = { lines: sealed(LINES, AS), propose: sealed(PROPOSAL, { ...AS, round: 1, what: "propose" }), left: sealed({ title: "Cart total", summary: "One adds VAT, the other takes it off.", severity: "high" }, { ...AS, round: 1, what: "leave-to-people" }) };
  for (const text of Object.values(texts)) expect(ConflictSealedSchema.safeParse(text).success).toBe(true);
  expect(open(texts.lines, AS, REPO)).toEqual(LINES);
  expect(open(texts.propose, { ...AS, round: 1, what: "propose" }, REPO)).toEqual(PROPOSAL);
  expect(open(texts.left, { ...AS, round: 1, what: "leave-to-people" }, REPO)).toEqual({ title: "Cart total", summary: "One adds VAT, the other takes it off.", severity: "high" });
});

test("the office sees none of it, nor that two texts are the same", () => {
  const [once, twice] = [sealed(LINES, AS), sealed(LINES, AS)];
  expect(once).not.toBe(twice);
  expect(Buffer.from(once, "base64").toString("latin1")).not.toMatch(/total|sum|places|version/);
});

// Another plugin may come to be written from the protocol's words alone. This follows them, with none of seal.ts.
test("it is made as the protocol says", async () => {
  const { subtle } = globalThis.crypto;
  const encode = (text: string) => new TextEncoder().encode(text);
  const from = await subtle.importKey("raw", encode(REPO), "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encode(AS.id), info: encode("isoplan-conflict") }, from, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const how = (iv: Uint8Array<ArrayBuffer>) => ({ name: "AES-GCM", iv, additionalData: encode(conflictSealedWith(AS)), tagLength: 128 });
  const bytes = new Uint8Array(Buffer.from(sealed(LINES, AS), "base64"));
  expect(JSON.parse(new TextDecoder().decode(await subtle.decrypt(how(bytes.slice(0, 12)), key, bytes.slice(12))))).toEqual(LINES);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const theirs = Buffer.concat([iv, new Uint8Array(await subtle.encrypt(how(iv), key, encode(JSON.stringify(LINES))))]).toString("base64");
  expect(open(theirs, AS, REPO)).toEqual(LINES);
});

describe("it doesn't open as anything else", () => {
  test.each<[string, Partial<SealedAs>]>([
    ["another conflict", { id: "cf-02" }],
    ["another session's", { by: "kims-session" }],
    ["another round", { round: 1 }],
    ["something else said", { what: "propose" }],
  ])("%s", (_, other) => expect(open(sealed(LINES, AS), { ...AS, ...other }, REPO)).toBeNull());

  test("a proposal of an earlier round, passed on again", () => {
    const first = sealed(PROPOSAL, { id: "cf-01", by: "kims-session", round: 1, what: "propose" });
    expect(open(first, { id: "cf-01", by: "kims-session", round: 2, what: "propose" }, REPO)).toBeNull();
  });

  test("in another repo", () => expect(open(sealed(LINES, AS), AS, "5f".repeat(32))).toBeNull());

  test("changed on its way: any byte of it, cut short, or not a sealed text at all", () => {
    const bytes = Buffer.from(sealed(LINES, AS), "base64");
    for (let n = 0; n < bytes.length; n++) {
      const other = Buffer.from(bytes);
      other[n]! ^= 1;
      expect(open(other.toString("base64"), AS, REPO), `byte ${n}`).toBeNull();
    }
    for (const length of [0, 12, 27, 28, bytes.length - 1]) expect(open(bytes.subarray(0, length).toString("base64"), AS, REPO), `${length} bytes`).toBeNull();
    expect(open("not base64 at all", AS, REPO)).toBeNull();
  });

  test("sealed by a clone, but not what the protocol says is in it", () => {
    // It can only come from a computer with a clone, and it is still checked.
    const out = { version: LINES.version, places: [{ from: 9, count: 1, lines: "a\n" }, { from: 2, count: 1, lines: "b\n" }] };
    expect(seal(out, AS, REPO, patterns)).toMatchObject({ why: "invalid" });
  });
});

describe("what never leaves the computer", () => {
  const refused = (made: { sealed: string } | NotSealed) => {
    if ("sealed" in made) throw new Error("it was sealed");
    return made;
  };
  // Put together here, so that no scan of this repo takes it for one.
  const SECRET = ["ghp", "Ab3".repeat(12)].join("_");

  test("a secret in any of the lines or words, named by its pattern and not by itself", () => {
    const line = { ...LINES, places: [LINES.places[0]!, { from: 12, count: 0, lines: `const token = "${SECRET}";\n` }] };
    const texts = [seal(line, AS, REPO, patterns), ...["why", "summary", "title"].map((field) => seal({ ...PROPOSAL, [field]: field === "title" ? SECRET.slice(0, 40) : SECRET }, { ...AS, round: 1, what: "propose" }, REPO, patterns))];
    for (const made of texts) {
      expect(refused(made).why).toBe("secret");
      expect(JSON.stringify(made)).not.toContain(SECRET.slice(4, 20));
    }
  });

  test("anything, while the secret patterns can't be read", () => expect(seal(LINES, AS, REPO, null)).toEqual({ why: "secret", detail: UNREADABLE }));

  test("more than one text may hold", () => {
    const places = (bytes: number) => ({ ...LINES, places: [{ from: 1, count: 1, lines: `${"é".repeat(bytes / 2)}\n` }] });
    expect(refused(seal(places(MAX_CONFLICT_UNSEALED_BYTES), AS, REPO, patterns)).why).toBe("too-long");
    expect(ConflictSealedSchema.safeParse(sealed(places(MAX_CONFLICT_UNSEALED_BYTES - 200), AS)).success).toBe(true);
  });
});
