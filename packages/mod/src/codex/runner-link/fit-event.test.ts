// What of an event is left when it is too large for Isoplan's app: enough to count its edits.

import { expect, test } from "vitest";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { fitEvent } from "./fit-event.js";

const post = (tool_name: string, tool_input: unknown, tool_response: unknown = "ok") =>
  ({ source: "codex", session: "t1", thread: "t1", event: "PostToolUse", at: 1, data: { cwd: "/repo", tool_use_id: "c1", tool_name, tool_input, tool_response } }) as unknown as AgentEvent;
const data = (event: AgentEvent) => fitEvent(event).data as unknown as { tool_use_id: string; tool_input: { command: string }; tool_response: unknown };
const LONG = "x".repeat(3_000_000);

test("one that fits goes as it is", () => {
  const event = post("Bash", { command: "ls" });
  expect(fitEvent(event)).toBe(event);
});

test("a huge patch still names each file it changes, and a huge command keeps its start", () => {
  const patch = ["*** Begin Patch", "*** Add File: a.ts", `+${LONG}`, "*** Update File: b.ts", "*** Move to: c.ts", "@@", `-${LONG}`, "*** End Patch"].join("\n");
  expect(data(post("apply_patch", { command: patch }))).toMatchObject({ tool_use_id: "c1", tool_input: { command: "*** Begin Patch\n*** Add File: a.ts\n*** Update File: b.ts\n*** Move to: c.ts\n*** End Patch" } });
  expect(data(post("Bash", { command: `cat > big.txt <<EOF\n${LONG}\nEOF` })).tool_input.command).toMatch(/^cat > big\.txt/);
});

test("nothing is ever over the megabyte the app takes, whatever a tool was given or gave", () => {
  const deep = Array.from({ length: 5000 }, (_, i) => ({ [`k${i}`]: LONG.slice(0, 2000), "\u0000": ["\u0001".repeat(500)] }));
  for (const event of [post("Bash", { command: "ls" }, LONG), post("mcp__x__y", { rows: deep, more: { deep } }, { deep }), post("Bash", { command: "\u0001".repeat(900_000) })]) {
    const fitted = fitEvent(event);
    expect(JSON.stringify(fitted).length).toBeLessThan(1 << 20);
    expect(fitted.data).toMatchObject({ tool_use_id: "c1", cwd: "/repo" });
  }
});
