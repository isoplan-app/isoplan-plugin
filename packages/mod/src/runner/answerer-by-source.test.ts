// Each session is asked by its own coding agent's answerer, and a failure is told in that agent's words.

import { expect, test } from "vitest";
import { failureText } from "./answer-failures.js";
import { answererBySource } from "./answerer-by-source.js";
import type { Answerer, Lead } from "./answerer.js";

const lead: Lead = { cwd: "C:/w", working: false, compacted: false, context: 1, lastActive: 1 };

test("a session goes to the answerer of its source, and one of no source known here to none", async () => {
  const closed: string[] = [];
  const named = (name: string): Answerer => ({ lead: async () => ({ ...lead, cwd: name }), ask: async (session) => ({ ok: true, text: `${name} ${session}`, usage: null }), close: () => void closed.push(name) });
  const answerer = answererBySource({ "claude-code": named("claude"), codex: named("codex") });
  const asked = { instructions: "", request: "", timeoutMs: 1 };
  expect((await answerer.lead("codex:a"))?.cwd).toBe("codex");
  expect(await answerer.ask("claude-code:a", lead, asked)).toMatchObject({ text: "claude claude-code:a" });
  expect(await answerer.lead("gemini:a")).toBeNull();
  expect(await answerer.ask("gemini:a", lead, asked)).toMatchObject({ ok: false, kind: "not-set-up" });
  answerer.close();
  expect(closed).toEqual(["claude", "codex"]);
});

test("a Codex session's failure names Codex, never a fork, a runner or Claude Code; a Claude Code session's is as it was", () => {
  for (const kind of ["timed-out", "failed", "not-set-up", "no-codex"] as const) {
    expect(failureText("codex:a", kind)).toMatch(/Codex/);
    expect(failureText("codex:a", kind)).not.toMatch(/fork|runner|Claude/);
  }
  expect(failureText("claude-code:a", "timed-out")).toBe("the fork took too long to answer");
  expect(failureText("claude-code:a", "not-set-up")).toBe("this machine can't run the fork; its owner can see why in the runner's log");
});
