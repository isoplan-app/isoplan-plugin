// Two agents that changed the same lines agree on them (isoplan-app#490): the messages, their bounds, what
// the office can and can't read of them, and that a side from before them still reads the other.

import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  ConflictLeftToPeopleSchema,
  ConflictLinesSchema,
  ConflictProposalSchema,
  ConflictStateSchema,
  conflictHasEnded,
  conflictLinesText,
  conflictOutcomeRound,
  conflictSealedWith,
  MAX_CONFLICT_CHANGES,
  MAX_CONFLICT_COMMITS,
  MAX_CONFLICT_PLACES,
  MAX_CONFLICT_SUMMARY_LENGTH,
  MAX_CONFLICT_TITLE_LENGTH,
  MAX_CONFLICT_UNSEALED_BYTES,
  MAX_CONFLICT_VERSIONS,
  MAX_CONFLICT_WHY_LENGTH,
  parseDataLayerMessage,
  parseOfficeServerMessage,
  PROTOCOL_VERSION as v,
} from "./index.js";
import { leadId, sessionId } from "./session-id.js";

const id = "cf-0a1b2c3d4e5f";
const kim = sessionId("codex", "01a2a9ba-c91e-7f31-bdf9-a258ab193c31");
const sam = sessionId("claude-code", "0b5c4d3e-0000-4000-8000-000000000001");
const samsAgent = leadId("claude-code", "0b5c4d3e-0000-4000-8000-000000000001");
const hash = (digit: string) => digit.repeat(32);

// As ConflictSealedSchema says a text is sealed and opened, with the secret ConflictHashSchema says a version of a file has.
const utf8 = (text: string) => new TextEncoder().encode(text);
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
const ROOT = "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nauthor Sam <sam@example.com> 1700000000 +0000\ncommitter Sam <sam@example.com> 1700000000 +0000\n\nThe shop\n";
const secretOf = async (rootCommit: string, contents = "total = 0;\n") => {
  const repos = await crypto.subtle.importKey("raw", utf8(hex(await crypto.subtle.digest("SHA-256", utf8(rootCommit)))), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", repos, utf8(contents)));
};
const versionsSecret = await secretOf(ROOT);
const keyOf = async (conflict: string, secret: string) =>
  crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: utf8(conflict), info: utf8("isoplan-conflict") }, await crypto.subtle.importKey("raw", utf8(secret), "HKDF", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
type SealedAs = Parameters<typeof conflictSealedWith>[0];
const asKims: SealedAs = { id, by: kim, round: 1, what: "propose" };
const seal = async (text: string, as = asKims) => {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const made = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: utf8(conflictSealedWith(as)) }, await keyOf(as.id, versionsSecret), utf8(text));
  return btoa(Array.from([...nonce, ...new Uint8Array(made)], (byte) => String.fromCharCode(byte)).join(""));
};
const open = async (text: string, as: SealedAs, secret = versionsSecret) => {
  const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: utf8(conflictSealedWith(as)) }, await keyOf(as.id, secret), bytes.subarray(12));
  return new TextDecoder().decode(opened);
};
/** What a computer sends of `bytes` bytes once they are sealed. */
const sealed = (bytes: number) => seal("x".repeat(bytes));
const words = await sealed(300);

const otherSide = { session: sam, person: "Sam" };
const conflict = { type: "conflict", v, agent: leadId("codex", "01a2a9ba-c91e-7f31-bdf9-a258ab193c31"), file: "cart.ts", key: hash("a"), text: "Possible conflict: {file} was also edited 10m ago." };
const versions = [{ version: hash("c"), changed: [{ from: 9, count: 1, holds: hash("d") }, { from: 12, count: 0, holds: hash("e") }] }, { version: hash("f"), changed: [] }];
const history = { commits: [hash("1"), hash("2")], older: hash("3") };
const check = { type: "conflict-check", v, id, now: hash("b"), versions, history };
const standing = { id, session: sam, agent: samsAgent, fileKey: hash("a"), with: { session: kim, person: "Kim" }, revision: 1, state: "proposed", round: 1, said: { by: kim, round: 1, outcome: "propose", sealed: words, version: hash("c") } };
const propose = { type: "conflict-outcome", v, id, key: "call_1", round: 1, outcome: "propose", holds: hash("d"), sealed: words, version: hash("c") };

/** `message` without `field`: as a side from before that field sends it, or reads it. */
const without = <T extends object>(message: T, field: keyof T) => Object.fromEntries(Object.entries(message).filter(([key]) => key !== field));

const unsealed = <T extends { sealed: unknown; version: unknown }>(message: T) => without(without(message, "sealed"), "version");

// Each message that crosses the wire: valid, then with one field wrong, and that field.
const fromAnApp = {
  "conflict-check": [check, { now: "cart.ts" }, "now"],
  "conflict-checked": [{ type: "conflict-checked", v, id, session: sam, result: "touches", sealed: words, version: hash("c") }, { result: "maybe" }, "result"],
  "conflict-outcome propose": [propose, { outcome: "insist" }, "outcome"],
  "conflict-outcome agree": [{ ...unsealed(propose), outcome: "agree" }, { holds: undefined }, "holds"],
  "conflict-outcome leave-to-people": [{ ...without(propose, "holds"), outcome: "leave-to-people", round: 0 }, { sealed: undefined }, "sealed"],
  "conflict-changed": [{ type: "conflict-changed", v, id, session: kim }, { id: "c-1" }, "id"],
  "conflict-told-shown": [{ type: "conflict-told-shown", v, id, session: kim, revision: 2, holds: hash("d") }, { revision: 0 }, "revision"],
} as const;
const fromTheOffice = {
  "conflict with the other side": [{ ...conflict, between: { id, ...otherSide } }, { between: { id: "c-1", ...otherSide } }, "between.id"],
  "conflict with everything there is to say of the other side": [{ ...conflict, between: { id, ...otherSide, title: "Cart work", own: true, closed: true, shownBefore: true, noMoreRounds: true, again: true } }, { between: { id, ...otherSide, own: false } }, "between.own"],
  "conflict-check passed on": [{ ...check, session: sam, agent: samsAgent, fileKey: hash("a") }, { fileKey: "src/cart.ts" }, "fileKey"],
  "conflict-check passed on, of a conflict that is agreed": [{ ...check, session: sam, agent: samsAgent, fileKey: hash("a"), agreed: true }, { agreed: false }, "agreed"],
  "conflict-compare": [{ type: "conflict-compare", v, id, session: kim }, { session: "" }, "session"],
  "conflict-checked passed on": [{ type: "conflict-checked", v, id, session: sam, result: "clean" }, { session: "" }, "session"],
  "conflict-told": [{ type: "conflict-told", v, conflict: standing }, { conflict: { ...standing, state: "lost" } }, "conflict.state"],
  "conflict-told a session was told before": [{ type: "conflict-told", v, conflict: { ...standing, noMoreRounds: true }, shownBefore: true }, { shownBefore: false }, "shownBefore"],
  "conflict-outcome-answer": [{ type: "conflict-outcome-answer", v, id, key: "call_1", ok: true, conflict: standing }, { ok: "yes" }, "ok"],
  "conflict-outcome-answer refused": [{ type: "conflict-outcome-answer", v, id, key: "call_1", ok: false, code: "already-proposed", instead: "Sam's agent proposed first: answer that.", conflict: standing }, { instead: undefined }, "instead"],
} as const;

describe.each([
  ["from an app", fromAnApp, parseDataLayerMessage],
  ["from the office", fromTheOffice, parseOfficeServerMessage],
] as const)("%s", (_, messages, parse) => {
  test.each(Object.entries(messages))("%s parses whole, and not with a field wrong", (_name, [message, wrong, path]) => {
    expect(parse(message)).toEqual({ ok: true, message });
    const broken = parse({ ...message, ...wrong });
    expect(broken).toMatchObject({ ok: false, kind: "invalid" });
    expect(!broken.ok && broken.error).toContain(path);
  });
});

test("a check reaches the other app only as the office passes it on, with whose file it is about", () => {
  expect(parseOfficeServerMessage(check)).toMatchObject({ ok: false, kind: "invalid" });
});

describe("what the office can read", () => {
  // Every field an agent's words, a line or a path could stand in, put beside the seal by a mistaken app.
  const readable = { title: "Cart total", summary: "Adds the tax first.", why: "The tax came last.", severity: "medium", lines: "total += tax;\n", file: "src/cart.ts", path: "src/cart.ts" };
  const passes = (message: unknown, parse: (value: unknown) => { ok: boolean }) => JSON.stringify(parse(message));

  test.each(["conflict-check", "conflict-checked", "conflict-outcome propose", "conflict-outcome leave-to-people", "conflict-told-shown", "conflict-changed"] as const)("%s: what stands beside the seal is dropped as it arrives", (name) => {
    const [message] = fromAnApp[name];
    expect(parseDataLayerMessage({ ...message, ...readable })).toEqual({ ok: true, message });
  });

  test("a sealed text is base64, so words sent as they are close the link rather than reach the office's memory", () => {
    for (const text of ["total += tax;\n".repeat(20), '{"title":"Cart total"}', "", words.slice(0, 36)]) expect(parseDataLayerMessage({ ...propose, sealed: text })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a changed place in a check has only numbers and a hash, and a commit is only a hash", () => {
    const message = { ...check, versions: [{ ...versions[0], changed: [{ from: 9, count: 1, holds: hash("d"), lines: "total += tax;\n" }] }], history: { ...history, message: "Count the tax" } };
    expect(passes(message, parseDataLayerMessage)).not.toContain("tax");
    for (const commits of [["9d2f0c4b7a16e385d0c1b2a3f4e5d6c7b8a90123"], [{ commit: hash("1") }]]) expect(parseDataLayerMessage({ ...check, history: { commits } })).toMatchObject({ ok: false, kind: "invalid" });
  });
});

describe("bounds", () => {
  const checked = (text: string) => parseDataLayerMessage({ ...fromAnApp["conflict-checked"][0], sealed: text });

  test("what is sealed may have MAX_CONFLICT_UNSEALED_BYTES, and is then still taken; more isn't", async () => {
    expect(checked(await sealed(MAX_CONFLICT_UNSEALED_BYTES))).toMatchObject({ ok: true });
    expect(checked(await sealed(MAX_CONFLICT_UNSEALED_BYTES + 3))).toMatchObject({ ok: false, kind: "invalid" });
    expect(checked(await sealed(1))).toMatchObject({ ok: true });
  });

  test("a check has its most versions, each with its most changes, and stays far under the office's 4 MiB message", () => {
    const full = (n: number, changes: number) => ({ ...check, versions: Array.from({ length: n }, () => ({ version: hash("c"), changed: Array.from({ length: changes }, (_, i) => ({ from: 1_000_000 + 2 * i, count: 1, holds: hash("d") })) })) });
    expect(parseDataLayerMessage(full(MAX_CONFLICT_VERSIONS, MAX_CONFLICT_CHANGES))).toMatchObject({ ok: true });
    expect(JSON.stringify(full(MAX_CONFLICT_VERSIONS, MAX_CONFLICT_CHANGES)).length).toBeLessThan(1024 * 1024);
    expect(parseDataLayerMessage(full(MAX_CONFLICT_VERSIONS + 1, 1))).toMatchObject({ ok: false });
    expect(parseDataLayerMessage(full(1, MAX_CONFLICT_CHANGES + 1))).toMatchObject({ ok: false });
    // A file this side has no earlier version of: the other side can still see that both are the same now.
    expect(parseDataLayerMessage(full(0, 0))).toMatchObject({ ok: true });
  });

  test("a check names its most commits, none, or doesn't say", () => {
    const named = (commits: number) => parseDataLayerMessage({ ...check, history: { commits: Array.from({ length: commits }, () => hash("1")) } });
    expect(named(MAX_CONFLICT_COMMITS)).toMatchObject({ ok: true });
    expect(named(0)).toMatchObject({ ok: true });
    expect(named(MAX_CONFLICT_COMMITS + 1)).toMatchObject({ ok: false });
    expect(parseDataLayerMessage(without(check, "history"))).toEqual({ ok: true, message: without(check, "history") });
  });

  test("a place starts at a line or before the first, with no lines or some", () => {
    const at = (change: object) => parseDataLayerMessage({ ...check, versions: [{ version: hash("c"), changed: [{ from: 0, count: 0, holds: hash("d"), ...change }] }] });
    expect(at({})).toMatchObject({ ok: true });
    for (const wrong of [{ from: -1 }, { count: -1 }, { from: 1.5 }]) expect(at(wrong)).toMatchObject({ ok: false });
  });

  // A note is today's whatever else it says: no name or title of the office's may cost the agent the note.
  test("a long name or title doesn't cost the later agent its note", () => {
    const message = { ...conflict, between: { id, session: sam, person: "S".repeat(1000), title: "t".repeat(5000) } };
    expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
  });
});

test("only a comparison that found lines that touch sends any, and it always does", () => {
  const checked = fromAnApp["conflict-checked"][0];
  for (const result of ["same", "clean", "cannot-tell"]) {
    expect(parseDataLayerMessage({ ...unsealed(checked), result })).toMatchObject({ ok: true });
    expect(parseDataLayerMessage({ ...checked, result })).toMatchObject({ ok: false });
  }
  expect(parseDataLayerMessage(unsealed(checked))).toMatchObject({ ok: false });
});

test("a proposal has its lines and their hash, an agree the hash of its own file's, and both name a proposal's round", () => {
  const send = (change: object) => parseDataLayerMessage({ ...propose, ...change });
  for (const wrong of [{ holds: undefined }, { sealed: undefined }, { round: 0 }, { outcome: "agree", round: 0 }, { outcome: "agree", holds: undefined }, { outcome: "leave-to-people", sealed: undefined }]) expect(send(wrong)).toMatchObject({ ok: false });
  // Left to the people before anyone proposed.
  expect(send({ outcome: "leave-to-people", holds: undefined, round: 0 })).toMatchObject({ ok: true });
});

test("a sealed text comes with the version its key is made from, so an app that restarted can open it", () => {
  for (const name of ["conflict-checked", "conflict-outcome propose", "conflict-outcome leave-to-people"] as const) expect(parseDataLayerMessage({ ...fromAnApp[name][0], version: undefined })).toMatchObject({ ok: false });
  expect(parseDataLayerMessage({ ...fromAnApp["conflict-outcome agree"][0], version: hash("c") })).toMatchObject({ ok: false });
});

test("an outcome's round is the proposal's own number, and of any other the proposal's it answers", () => {
  expect([0, 1, 2].map((made) => conflictOutcomeRound("propose", made))).toEqual([1, 2, 3]);
  expect([1, 2].map((made) => conflictOutcomeRound("agree", made))).toEqual([1, 2]);
  expect([0, 1, 2].map((made) => conflictOutcomeRound("leave-to-people", made))).toEqual([0, 1, 2]);
});

test("a conflict has ended once it is resolved, left to the people or opened again: an answer may still come to one that had none in time", () => {
  expect(ConflictStateSchema.options.filter(conflictHasEnded)).toEqual(["resolved", "opened-again", "for-people"]);
});

describe("what is sealed", () => {
  const place = { from: 9, count: 1, lines: "total += tax;\n" };
  const lines = { version: hash("c"), places: [place, { from: 12, count: 0, lines: "round(total);\n" }] };
  const proposal = { ...lines, title: "Cart total", summary: "Adds the tax first.", severity: "medium", why: "Your rounding needs the tax in it." };

  test("the lines, a proposal, and what is left to the people each parse whole", () => {
    expect(ConflictLinesSchema.parse(lines)).toEqual(lines);
    expect(ConflictProposalSchema.parse(proposal)).toEqual(proposal);
    const { version: _, places: __, ...left } = proposal;
    expect(ConflictLeftToPeopleSchema.parse(left)).toEqual(left);
    expect(ConflictLeftToPeopleSchema.safeParse(without(left, "why")).success).toBe(true);
    expect(ConflictProposalSchema.safeParse(without(proposal, "why")).success).toBe(false);
  });

  test("a line is kept as it is: its spaces, its line ending, none at the end of the file, and no lines at all", () => {
    for (const text of ["  total += tax;\r\n", "\n\n", "}", ""]) expect(ConflictLinesSchema.parse({ ...lines, places: [{ ...place, lines: text }] }).places[0]!.lines).toBe(text);
  });

  test("words for people have today's notice's limits", () => {
    const say = (change: object) => ConflictProposalSchema.safeParse({ ...proposal, ...change }).success;
    expect(say({ title: "x".repeat(MAX_CONFLICT_TITLE_LENGTH), summary: "x".repeat(MAX_CONFLICT_SUMMARY_LENGTH), why: "x".repeat(MAX_CONFLICT_WHY_LENGTH) })).toBe(true);
    for (const wrong of [{ title: "x".repeat(MAX_CONFLICT_TITLE_LENGTH + 1) }, { title: " " }, { summary: "x".repeat(MAX_CONFLICT_SUMMARY_LENGTH + 1) }, { why: "x".repeat(MAX_CONFLICT_WHY_LENGTH + 1) }, { severity: "urgent" }]) expect(say(wrong)).toBe(false);
  });

  // The other side puts each place's lines into the version by its numbers: out of order or over one another they make another file.
  test("the places are in the file's order, and none lies over another", () => {
    const at = (...places: [from: number, count: number][]) => ConflictLinesSchema.safeParse({ ...lines, places: places.map(([from, count]) => ({ from, count, lines: "x\n" })) }).success;
    expect(at([9, 1], [10, 1])).toBe(true);
    expect(at([0, 0], [1, 2], [3, 1], [8, 0])).toBe(true);
    for (const wrong of [[[12, 1], [9, 1]], [[9, 2], [10, 1]], [[9, 1], [9, 1]], [[9, 0], [9, 0]], []] as [number, number][][]) expect(at(...wrong)).toBe(false);
    expect(at(...Array.from({ length: MAX_CONFLICT_PLACES + 1 }, (_, i): [number, number] => [2 * i + 1, 1]))).toBe(false);
  });

  test("two files are the same there only with the same version, places and lines", () => {
    const texts = [
      lines,
      { ...lines, version: hash("f") },
      { ...lines, places: [place] },
      { ...lines, places: [{ ...place, from: 10 }, lines.places[1]!] },
      { ...lines, places: [{ ...place, count: 2 }, lines.places[1]!] },
      { ...lines, places: [{ ...place, lines: "total += tax;" }, lines.places[1]!] },
      { ...lines, places: [{ ...place, lines: "total += tax;\r\n" }, lines.places[1]!] },
      // The same text, with the line in the other place.
      { ...lines, places: [{ ...place, lines: "" }, { from: 12, count: 0, lines: "total += tax;\nround(total);\n" }] },
    ].map(conflictLinesText);
    expect(new Set(texts).size).toBe(texts.length);
    // What else a proposal holds doesn't count, so a proposal and a file's own lines can be compared.
    expect(conflictLinesText(proposal)).toBe(texts[0]);
  });

  // So an app that restarted, and holds nothing of the conflict, can go on.
  test("a told conflict and a clone of the repo are all it takes to read what was said, and its first commit isn't enough", async () => {
    const told = parseOfficeServerMessage({ type: "conflict-told", v, conflict: { ...standing, said: { ...standing.said, sealed: await seal(JSON.stringify(proposal)) } } });
    if (!told.ok || told.message.type !== "conflict-told") throw new Error("not told");
    const { said, ...conflict } = told.message.conflict;
    expect(ConflictProposalSchema.parse(JSON.parse(await open(said.sealed, { id: conflict.id, by: said.by, round: said.round, what: said.outcome })))).toEqual(proposal);
    await expect(open(said.sealed, asKims, await secretOf("another root commit"))).rejects.toThrow();
    await expect(open(said.sealed, asKims, await secretOf(ROOT, "total = 1;\n"))).rejects.toThrow();
  });

  test("a sealed text opens only as what it was sealed as: its conflict, its sender, its round and what it is", async () => {
    const text = await seal("total += tax;");
    expect(await open(text, { ...asKims })).toBe("total += tax;");
    for (const other of [{ id: "cf-ff" }, { by: sam }, { round: 2 }, { what: "leave-to-people" as const }, { what: "lines" as const }]) await expect(open(text, { ...asKims, ...other })).rejects.toThrow();
  });
});

describe("one side is older", () => {
  const at = "2026-12-29T09:00:00.000Z";
  const welcome = { type: "welcome", v, projects: ["github.com/acme/shop"], fileKeys: true, agreesOnConflicts: true };
  const hello = { type: "runner", v, account: { id: "git:Kim", name: "Kim" }, machine: { name: "kim-laptop" }, drive: true, agreesOnConflicts: true };
  const facts = {
    session: { id: kim, source: "codex", lead: conflict.agent, title: "main", titleFrom: "branch", branch: "main", lastActive: at, status: "active", lights: "on", agreesOnConflicts: true },
    agents: [],
    edits: [],
    reads: [],
    waits: [],
    reports: [],
  };
  // The messages that gained a field, as protocol 0.29.0 has them: what is out there reads and sends these.
  const asOf0_29 = {
    conflict: z.object({ type: z.literal("conflict"), v: z.literal(1), agent: z.string().min(1), file: z.string().min(1), key: z.string().min(1).optional(), text: z.string().min(1) }),
    welcome: z.object({ type: z.literal("welcome"), v: z.literal(1), projects: z.array(z.string().min(1)), fileKeys: z.literal(true).optional() }),
    hello: z.object({ type: z.literal("runner"), v: z.literal(1), account: z.object({ id: z.string().min(1), name: z.string() }), machine: z.object({ name: z.string().min(1) }), drive: z.boolean().optional() }),
  };

  test.each([
    ["a computer, a note", asOf0_29.conflict, { ...conflict, between: { id, ...otherSide } }, "between", parseOfficeServerMessage],
    ["a computer, the welcome", asOf0_29.welcome, welcome, "agreesOnConflicts", parseOfficeServerMessage],
    ["an office, a computer's hello", asOf0_29.hello, hello, "agreesOnConflicts", parseDataLayerMessage],
  ] as const)("%s: the older side reads it without the new field, and what it sends without that field is read as before", (_, older, message, field, parse) => {
    const before = without(message as Record<string, unknown>, field);
    expect(older.parse(message)).toEqual(before);
    expect(parse(before)).toEqual({ ok: true, message: before });
    expect(parse(message)).toEqual({ ok: true, message });
  });

  test("a session says that it can, as true or not at all", () => {
    const full = (session: object) => ({ type: "full", v, seq: 0, facts: { ...facts, session } });
    expect(parseDataLayerMessage(full(facts.session))).toEqual({ ok: true, message: full(facts.session) });
    expect(parseDataLayerMessage(full(without(facts.session, "agreesOnConflicts")))).toMatchObject({ ok: true });
    expect(parseDataLayerMessage(full({ ...facts.session, agreesOnConflicts: false }))).toMatchObject({ ok: false });
  });

  test.each([
    ...Object.entries(fromAnApp).map(([name, [message]]) => [name, message, parseDataLayerMessage] as const),
    ...Object.entries(fromTheOffice).map(([name, [message]]) => [name, message, parseOfficeServerMessage] as const),
  ])("%s from a later side is read without what isn't known here", (_, message, parse) => {
    const later = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(later) : typeof value === "object" && value !== null ? { ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, later(inner)])), fromLater: { a: 1 } } : value;
    expect(parse(later(message))).toEqual({ ok: true, message });
  });
});
