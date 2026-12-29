// Codex in a multiplayer session (isoplan-app#530, isoplan-app#490): what a computer, a session and an
// office each say of it, and that a side from before it, or from after, still reads the other.

import { describe, expect, test } from "vitest";
import { z } from "zod";
import { MAX_MULTIPLAYER_PROBLEM_LENGTH, parseDataLayerMessage, parseOfficeServerMessage, PROTOCOL_VERSION as v } from "./index.js";
import { leadId, sessionId } from "./session-id.js";

const at = "2026-12-29T09:00:00.000Z";
const id = "mp-0a1b2c3d4e5f";
const thread = "01a2a9ba-c91e-7f31-bdf9-a258ab193c31";
const session = sessionId("codex", thread);
const hello = { type: "runner", v, account: { id: "git:Noor", name: "Noor" }, machine: { name: "noor-laptop" }, drive: true, multiplayer: true, multiplayerInCodex: true };
const waiting = { id, from: "Adam", project: "github.com/acme/shop", title: "Refund button", summary: "Adds a refund button to the orders page." };
const invitations = { type: "multiplayer-invitations", v, waiting: [waiting], joinsFromSession: true };
const join = { type: "multiplayer-invitation-answer", v, multiplayer: id, answer: "accept", session };
const start = { id, session: thread, owner: "Adam", ownerSession: "claude-code:0b5c4d3e-0000-4000-8000-000000000001", colleague: "Noor", title: waiting.title, summary: waiting.summary, brief: "The orders page has no way to refund yet.", briefAt: at };
const joined = { type: "multiplayer-joined", v, multiplayer: id, session, start };

/** `message` without `field`: as a side from before that field sends it, or reads it. */
const without = <T extends object>(message: T, field: keyof T) => Object.fromEntries(Object.entries(message).filter(([key]) => key !== field));

test("a computer says that a Codex session on it can take part, as true or not at all", () => {
  expect(parseDataLayerMessage(hello)).toEqual({ ok: true, message: hello });
  const wrong = parseDataLayerMessage({ ...hello, multiplayerInCodex: false });
  expect(!wrong.ok && wrong.error).toContain("multiplayerInCodex");
});

test("a Codex session says that it can take part, and which it is a copy of, as Claude Code's do", () => {
  const facts = {
    session: { id: session, source: "codex", lead: leadId("codex", thread), title: "main", titleFrom: "branch", branch: "main", lastActive: at, status: "active", lights: "on", hooks: true, multiplayer: true, copiedFrom: [sessionId("codex", "01a2c268-8b98-72e3-8a21-9a49c67d53b8")] },
    agents: [],
    edits: [],
    reads: [],
    waits: [],
    reports: [],
  };
  const full = { type: "full", v, seq: 0, facts };
  expect(parseDataLayerMessage(full)).toEqual({ ok: true, message: full });
});

describe("joining in an open session", () => {
  const answer = (change: object) => parseDataLayerMessage({ ...join, ...change });

  test("only an accept names the session, and it names no place to open one in", () => {
    expect(answer({})).toEqual({ ok: true, message: join });
    for (const wrong of [{ answer: "decline" }, { place: "terminal" }]) {
      const result = answer(wrong);
      expect(!result.ok && result.error).toContain("session");
    }
    for (const plain of [{ answer: "decline" }, { place: "terminal" }]) expect(answer({ ...plain, session: undefined })).toMatchObject({ ok: true });
  });

  test("a session's id has the limit it has everywhere", () => {
    expect(answer({ session: "x".repeat(200) })).toMatchObject({ ok: true });
    expect(answer({ session: "x".repeat(201) })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("its answer gives the start or says what the problem is, never both or neither", () => {
    const problem = "Adam has ended it. Ask Adam to invite you again.";
    expect(parseOfficeServerMessage(joined)).toEqual({ ok: true, message: joined });
    const refused = { ...without(joined, "start"), problem };
    expect(parseOfficeServerMessage(refused)).toEqual({ ok: true, message: refused });
    for (const wrong of [{ ...joined, problem }, without(joined, "start")]) expect(parseOfficeServerMessage(wrong)).toMatchObject({ ok: false, kind: "invalid" });
  });

  // The session it names is recorded as a colleague's for good, and gets the owner's brief.
  test("a start is for the session and the multiplayer session it answers, or it is refused", () => {
    const other = parseOfficeServerMessage({ ...joined, start: { ...start, session: "01a2c268-8b98-72e3-8a21-9a49c67d53b8" } });
    expect(!other.ok && other.error).toContain("start.session");
    const elsewhere = parseOfficeServerMessage({ ...joined, start: { ...start, id: "mp-ff" } });
    expect(!elsewhere.ok && elsewhere.error).toContain("start.id");
  });

  test("a problem has its limit", () => {
    const tell = (length: number) => parseOfficeServerMessage({ ...without(joined, "start"), problem: "x".repeat(length) });
    expect(tell(MAX_MULTIPLAYER_PROBLEM_LENGTH)).toMatchObject({ ok: true });
    expect(tell(MAX_MULTIPLAYER_PROBLEM_LENGTH + 1)).toMatchObject({ ok: false, kind: "invalid" });
  });
});

describe("one side is older", () => {
  // The three messages Codex added a field to, as protocol 0.29.0 has them: what is out there reads and sends these.
  const Id = z.string().max(64).regex(/^mp-[0-9a-f]+$/);
  const asOf0_29 = {
    hello: z.object({
      type: z.literal("runner"),
      v: z.literal(1),
      account: z.object({ id: z.string().min(1), name: z.string() }),
      machine: z.object({ name: z.string().min(1) }),
      drive: z.boolean().optional(),
      multiplayer: z.literal(true).optional(),
    }),
    invitations: z.object({
      type: z.literal("multiplayer-invitations"),
      v: z.literal(1),
      waiting: z
        .array(
          z.object({
            id: Id,
            from: z.string().min(1).max(200),
            project: z.string().min(1),
            title: z.string().min(1),
            summary: z.string().min(1),
            view: z.string().min(1).optional(),
            page: z.string().min(1).optional(),
            problem: z.string().min(1).optional(),
          }),
        )
        .max(20),
    }),
    join: z.object({
      type: z.literal("multiplayer-invitation-answer"),
      v: z.literal(1),
      multiplayer: Id,
      answer: z.enum(["accept", "decline"]),
      place: z.enum(["driven", "terminal", "orca"]).optional(),
    }),
  };

  test.each([
    ["an office, a computer's hello", asOf0_29.hello, hello, "multiplayerInCodex", parseDataLayerMessage],
    ["a computer, the invitations", asOf0_29.invitations, invitations, "joinsFromSession", parseOfficeServerMessage],
    // An older office reads a plain accept, and would open Claude Code: why a session is named only to one that said joinsFromSession.
    ["an office, a join in an open session", asOf0_29.join, join, "session", parseDataLayerMessage],
  ] as const)("%s: the older side reads it without the new field, and what it sends without that field is read as before", (_, older, message, field, parse) => {
    const before = without(message as Record<string, unknown>, field);
    expect(older.parse(message)).toEqual(before);
    expect(parse(before)).toEqual({ ok: true, message: before });
  });

  test.each([
    ["the hello", hello, parseDataLayerMessage],
    ["the invitations", { ...invitations, waiting: [waiting] }, parseOfficeServerMessage],
    ["the join", join, parseDataLayerMessage],
    ["its answer", joined, parseOfficeServerMessage],
  ] as const)("%s from a later side is read without what isn't known here", (_, message, parse) => {
    const later = Object.fromEntries(Object.entries({ ...message, fromLater: { a: 1 } }).map(([key, value]) => [key, key === "start" ? { ...(value as object), fromLater: true } : key === "waiting" ? [{ ...waiting, fromLater: "b" }] : value]));
    expect(parse(later)).toEqual({ ok: true, message });
  });
});
