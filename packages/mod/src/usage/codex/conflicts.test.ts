import { expect, test } from "vitest";
import { A_DAY, codexFolder, DAY, event, head, item, NEXT_DAY, oneReply, record, said, subagentHead, turnStart, uuid, type Line } from "./fixture.js";

// The shapes a real Codex wrote (0.180): kit-codex/conflict.test.ts counts its files.
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim on branch kim-cart";
const TOLD = `${NOTE}\n\nCheck it with check_conflict.`;
const added = (minutes: number, text: string, kind = "hooks.additional_context"): Line =>
  item(minutes, "message", { role: "developer", content: [{ type: "input_text", text }], internal_chat_message_metadata_passthrough: { content_item_kinds: [kind] } });
const asked = (minutes: number, tool: string, text: string): Line => event(minutes, "item_completed", { item: { type: "McpToolCall", server: "isoplan", tool, status: "completed", result: { content: [{ type: "text", text }] } } });
const session = (id: string, ...lines: Line[]): Line[] => [...oneReply(id, 0), ...lines];

test("each note its agent was given counts, on its day: with a hook's answer, several at once, or from the tool it asked", async () => {
  const codex = codexFolder();
  codex.write(uuid(0, 1), session(uuid(0, 1), added(1, TOLD), added(A_DAY, `${TOLD}\n\nA late reply.\n\n${TOLD}`)));
  // The model is given the same answer again, by the script it called the tool from.
  codex.write(uuid(0, 2), session(uuid(0, 2), asked(1, "check_conflict", TOLD), item(1, "custom_tool_call_output", { call_id: "c1", output: [{ type: "input_text", text: TOLD }] })));
  const { days } = await codex.count();
  expect([days[DAY]!.conflicts, days[NEXT_DAY]!.conflicts]).toEqual([2, 2]);
  codex.remove();
});

test("the same words from anyone else are no note, a script's run has none, and a subagent's are its session's", async () => {
  const codex = codexFolder();
  const [lead, helper, script] = [uuid(0, 1), uuid(0, 2), uuid(0, 3)];
  codex.write(lead, session(lead, added(1, TOLD, "permissions.instructions"), added(1, `They said "${NOTE}"`), asked(2, "take_handover", TOLD), item(3, "message", { role: "user", content: [{ type: "input_text", text: TOLD }] })));
  expect((await codex.count()).days[DAY]!.conflicts).toBe(0);
  codex.write(helper, [subagentHead(helper, 0, lead, lead), ...turnStart(0, uuid(0, 9)), said(0), record(0, helper, uuid(0, 9), "r2", [1, 0, 1]), added(1, TOLD)]);
  codex.write(script, [head(script, 0, { source: "exec", originator: "codex_exec" }), ...session(script, added(1, TOLD)).slice(1)]);
  expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, subagents: 1, conflicts: 1 });
  codex.remove();
});
