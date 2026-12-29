// Which sessions a Codex session began as a copy of: by its own file, and by Codex for those before it.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { createOriginOf } from "./origin.js";

/** A session's file as Codex begins it. */
function fileOf(id: string, from?: string | null, first?: string) {
  const file = path.join(tempRoot(), `rollout-${id}.jsonl`);
  const meta = { type: "session_meta", timestamp: "2026-12-29T19:59:12.000Z", payload: { id, timestamp: "2026-12-29T19:59:12.000Z", ...(from !== undefined && { forked_from_id: from }), base_instructions: { text: "x".repeat(200_000) } } };
  fs.writeFileSync(file, `${first ?? JSON.stringify(meta)}\n${JSON.stringify({ type: "session_meta", payload: { id: "before", forked_from_id: "someone-elses" } })}\n`);
  return file;
}

/** Codex, which knows whose fork each of `known` is, and can't say of any other. */
function originWith(known: Record<string, string | null>, { answerMs = 0, withinMs = 2000 } = {}) {
  const asked: string[] = [];
  const reader = {
    async forkedFrom(session: string) {
      asked.push(session);
      if (answerMs) await new Promise((resolve) => setTimeout(resolve, answerMs));
      return session in known ? { from: known[session]! } : { problem: "no such session" };
    },
  };
  return { asked, originOf: createOriginOf(reader, { withinMs }) };
}

test("a fork names the session it was made from last, after the one that was made from, and so on, also those Isoplan never heard of", async () => {
  const { originOf, asked } = originWith({ b: "a", a: null });
  expect(await originOf("c", { transcript: fileOf("c", "b"), saysFork: true })).toEqual({ sessions: ["a", "b"], isAll: true });
  expect(asked).toEqual(["b", "a"]);
});

test("one that is no fork has none, and Codex isn't asked; so has one with no file yet, or one that can't be read", async () => {
  const { originOf, asked } = originWith({});
  const none = path.join(tempRoot(), "none.jsonl");
  for (const transcript of [fileOf("s"), fileOf("s", null), fileOf("s", undefined, "{ cut o"), fileOf("s", undefined, '{"type":"other"}'), none, null]) expect(await originOf("s", { transcript, saysFork: false })).toBeNull();
  expect(asked).toEqual([]);
});

test("a fork opened again is one still: its file says so, whatever Codex calls the start", async () => {
  expect(await originWith({ a: null }).originOf("b", { transcript: fileOf("b", "a"), saysFork: false })).toEqual({ sessions: ["a"], isAll: true });
});

test("one that says it is a fork is asked about where its file doesn't say of which, and is a copy of an unknown one while nobody does", async () => {
  const { originOf } = originWith({ b: "a", a: null, c: null });
  expect(await originOf("b", { transcript: null, saysFork: true })).toEqual({ sessions: ["a"], isAll: true });
  expect(await originOf("b", { transcript: fileOf("b"), saysFork: true })).toEqual({ sessions: ["a"], isAll: true });
  expect(await originOf("x", { transcript: null, saysFork: true })).toEqual({ sessions: [], isAll: false });
  // The two disagree, so neither is believed.
  expect(await originOf("c", { transcript: null, saysFork: true })).toEqual({ sessions: [], isAll: false });
});

test("what is known is given with a word that it isn't all, when Codex can't say what came before it, or takes too long", async () => {
  expect(await originWith({ b: "a" }).originOf("c", { transcript: fileOf("c", "b"), saysFork: true })).toEqual({ sessions: ["a", "b"], isAll: false });
  const slow = originWith({ b: "a", a: null }, { answerMs: 300, withinMs: 100 });
  const began = Date.now();
  expect(await slow.originOf("c", { transcript: fileOf("c", "b"), saysFork: true })).toEqual({ sessions: ["b"], isAll: false });
  expect(Date.now() - began).toBeLessThan(290);
});

test("two that name each other don't keep it going", async () => {
  expect(await originWith({ b: "a", a: "b" }).originOf("c", { transcript: fileOf("c", "b"), saysFork: true })).toEqual({ sessions: ["a", "b"], isAll: true });
});
