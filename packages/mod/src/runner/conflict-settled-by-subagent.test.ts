// Which hook of a coding agent's says that a subagent settled a conflict. How its session's person then
// reads it is tested in codex/tools/conflict-tools.test.ts, and with a real Codex in kit-codex/conflict.test.ts.

import { expect, test } from "vitest";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { settledBySubagent } from "./conflict-settled-by-subagent.js";

const REPORT = { title: "Cart total", severity: "medium", summary: "Kept both.", with: "Kim", file: "cart.ts" };
const after = (more: object = {}, data: object = {}) => ({ source: "codex", session: "s1", thread: "t2", at: 1, event: "PostToolUse", data: { tool_name: "mcp__isoplan__conflict_resolved", tool_input: REPORT, ...data }, ...more }) as unknown as AgentEvent;

test("only a subagent's own report that the tool took counts", () => {
  expect(settledBySubagent(after())).toEqual(REPORT);
  // Its own process shows the lead's.
  expect(settledBySubagent(after({ thread: "s1" }))).toBeNull();
  expect(settledBySubagent(after({ event: "PreToolUse" }))).toBeNull();
  expect(settledBySubagent(after({}, { tool_name: "mcp__isoplan__check_conflict" }))).toBeNull();
  expect(settledBySubagent(after({}, { tool_name: "mcp__theirs__conflict_resolved" }))).toBeNull();
  for (const input of [undefined, null, "x", { ...REPORT, severity: "huge" }]) expect(settledBySubagent(after({}, { tool_input: input }))).toBeNull();
});
