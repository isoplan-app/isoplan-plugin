// Whose copy a session is goes to Isoplan's app with the first that is told of it, whichever hook that is.

import { expect, test } from "vitest";
import { by } from "../../data-layer/agent-events/sessions-fixture.js";
import type { ForkedFrom } from "../../data-layer/agent-events/event.js";
import { withOrigin } from "./with-origin.js";

const FROM: ForkedFrom = { sessions: ["a"], isAll: true };

test("a fork's first event says what it was made from, once, and it is looked up once", async () => {
  const asked: unknown[] = [];
  const add = withOrigin(async (session, starting) => (asked.push([session, starting]), FROM));
  const lead = by("s", "/repo");
  const start = lead.event("SessionStart", { source: "fork", transcript_path: "/t.jsonl" });
  expect(await add(start)).toEqual({ ...start, forkedFrom: FROM });
  const prompt = lead.prompt("Hello");
  expect(await add(prompt)).toBe(prompt);
  expect(asked).toEqual([["s", { transcript: "/t.jsonl", saysFork: true }]]);
});

test("one whose start wasn't told says it with its first event that is, of those that come side by side with the first of them", async () => {
  const add = withOrigin(async (_session, { saysFork }) => (expect(saysFork).toBe(false), FROM));
  const lead = by("s", "/repo");
  const both = await Promise.all([add(lead.patch("a.ts")), add(lead.patch("b.ts"))]);
  expect(both.map((event) => event.forkedFrom)).toEqual([FROM, undefined]);
});

test("a subagent's thread, which Codex may begin as a copy of its lead's, says nothing of the session's, and nor does an ordinary session", async () => {
  const asked: string[] = [];
  const add = withOrigin(async (session) => (asked.push(session), null));
  const sub = by("s", "/repo", { thread: "t2" }).patch("a.ts");
  expect(await add(sub)).toBe(sub);
  expect(asked).toEqual([]);
  const start = by("s", "/repo").start();
  expect(await add(start)).toBe(start);
});
