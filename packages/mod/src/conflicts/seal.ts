// Sealing what one side of a conflict tells the other, so the office server passes on what it has no key to
// (isoplan-app#490). How it is made is the protocol's (ConflictSealedSchema); its key comes from the
// secret of a version of the file that both have, made in the two computers' exchange (hashes.ts). So only
// those two can open it, and only as what it was sealed as: that conflict, that sender, that round. A
// colleague with a clone can't, nor an office that has one and passes on what it is sent.
//
// No line or word is sealed that wasn't checked for secrets first, by the patterns a handover's brief and
// commits are checked with (runner/scan.ts), and lines not alone but where they are in the file
// (secret-near.ts). A file in numbers has none: only line numbers and hashes. And nothing opened is taken
// that isn't of the shape the protocol says.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { ConflictLeftToPeopleSchema, ConflictLinesSchema, ConflictNumbersSchema, ConflictProposalSchema, conflictSealedWith, MAX_CONFLICT_UNSEALED_BYTES, type ConflictLeftToPeople, type ConflictLines, type ConflictNumbers, type ConflictProposal } from "@isoplan/protocol";
import { scan, type Pattern } from "../runner/scan.js";
import { secretNear, type Around } from "./secret-near.js";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SCHEMAS = { lines: ConflictLinesSchema, propose: ConflictProposalSchema, "leave-to-people": ConflictLeftToPeopleSchema };

/** What a sealed text can be, and what is in each. */
export interface Unsealed {
  lines: ConflictLines;
  propose: ConflictProposal;
  "leave-to-people": ConflictLeftToPeople;
}
/** What a text is sealed as. `by`: the session that seals it. */
export interface SealedAs<W extends keyof Unsealed = keyof Unsealed> {
  id: string;
  by: string;
  round: number;
  what: W;
}
/** Why it wasn't sealed: `secret`, a secret pattern matched, or the patterns can't be read; `too-long`; `invalid`, it isn't of the protocol's shape. `detail` is for the log, and has none of the words. */
export type NotSealed = { why: "secret" | "too-long" | "invalid"; detail: string };

const keyOf = (secret: string, id: string) => Buffer.from(hkdfSync("sha256", secret, id, "isoplan-conflict", 32));

/** `content` sealed, or why it may not leave this computer. `patterns` are the secret patterns, null when they can't be read. `secret`: the version's. `around`: the texts that its lines are part of. */
export function seal<W extends keyof Unsealed>(content: Unsealed[W], as: SealedAs<W>, secret: string, patterns: Pattern[] | null, around: readonly Around[] = []): { sealed: string } | NotSealed {
  const parsed = SCHEMAS[as.what].safeParse(content);
  if (!parsed.success) return { why: "invalid", detail: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.code}`).join(", ") };
  const hit = scan(textIn(parsed.data), patterns) ?? secretNear(around, patterns);
  if (hit !== null) return { why: "secret", detail: hit };
  const text = Buffer.from(JSON.stringify(parsed.data));
  if (text.length > MAX_CONFLICT_UNSEALED_BYTES) return { why: "too-long", detail: `${text.length} bytes` };
  return { sealed: sealedText(text, as, secret) };
}

/** What `sealed` holds; null when it isn't what `as` says, was sealed for another version, in another exchange or another repo, or was changed on its way. */
export function open<W extends keyof Unsealed>(sealed: string, as: SealedAs<W>, secret: string): Unsealed[W] | null {
  const parsed = SCHEMAS[as.what].safeParse(opened(sealed, as, secret));
  return parsed.success ? (parsed.data as Unsealed[W]) : null;
}

/** This side's file in numbers, for the check of the session `by`. `secret`: the repo's, in the exchange (hashes.ts), since which version both have isn't known yet. */
export const sealNumbers = (numbers: ConflictNumbers, { id, by }: { id: string; by: string }, secret: string): string => sealedText(Buffer.from(JSON.stringify(numbers)), { id, by, round: 0, what: "numbers" }, secret);

/** The numbers of the other side's check; null as for `open`. */
export function openNumbers(sealed: string, { id, by }: { id: string; by: string }, secret: string): ConflictNumbers | null {
  const parsed = ConflictNumbersSchema.safeParse(opened(sealed, { id, by, round: 0, what: "numbers" }, secret));
  return parsed.success ? parsed.data : null;
}

type Bound = Parameters<typeof conflictSealedWith>[0];

function sealedText(text: Buffer, as: Bound, secret: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyOf(secret, as.id), nonce).setAAD(Buffer.from(conflictSealedWith(as)));
  return Buffer.concat([nonce, cipher.update(text), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

/** The JSON that was sealed; undefined when it doesn't open. */
function opened(sealed: string, as: Bound, secret: string): unknown {
  const bytes = Buffer.from(sealed, "base64");
  if (bytes.length < NONCE_BYTES + TAG_BYTES) return undefined;
  const decipher = createDecipheriv("aes-256-gcm", keyOf(secret, as.id), bytes.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES })
    .setAAD(Buffer.from(conflictSealedWith(as)))
    .setAuthTag(bytes.subarray(-TAG_BYTES));
  try {
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES)), decipher.final()]).toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Every word and line in it, each on lines of its own, as a pattern may look for a line's start. */
const textIn = (content: ConflictLines | ConflictProposal | ConflictLeftToPeople) =>
  [..."places" in content ? content.places.map((place) => place.lines) : [], ..."title" in content ? [content.title, content.summary, content.why ?? ""] : []].join("\n");
