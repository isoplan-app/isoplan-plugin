// The possible-conflict notes Isoplan gave the thread's agent (runner/agent-notes.ts). Codex keeps what a hook
// adds as a message of its own to the model, several notes in one; an agent that was told only the file gets
// its note with the answer of the tool it asks with, check_conflict.

import { CONFLICT_NOTE } from "../claude/fold-line.js";
import type { Day } from "../types.js";
import { fields, type Entry, type Fields } from "./values.js";

const FROM_HOOK = "hooks.additional_context";
const NOTE = new RegExp(`^${CONFLICT_NOTE}`, "gm");

const notesIn = (part: unknown): number => String(fields(part).text ?? "").match(NOTE)?.length ?? 0;
const partsOf = (content: unknown): unknown[] => (Array.isArray(content) ? content : []);

function fromHook({ role, content, internal_chat_message_metadata_passthrough: about }: Fields): number {
  if (role !== "developer") return 0;
  // Older versions don't say what each part of a message is.
  const kinds = fields(about).content_item_kinds;
  return partsOf(content).reduce<number>((n, part, i) => n + (!Array.isArray(kinds) || kinds[i] === FROM_HOOK ? notesIn(part) : 0), 0);
}

function fromTool({ type, server, tool, result }: Fields): number {
  if (type !== "McpToolCall" || server !== "isoplan" || tool !== "check_conflict") return 0;
  return partsOf(fields(result).content).reduce<number>((n, part) => n + notesIn(part), 0);
}

export function conflictsOf() {
  const given: Record<Day, number> = {};
  return {
    see({ type, payload, day }: Entry): void {
      if (!day) return;
      const notes = type === "response_item" && payload.type === "message" ? fromHook(payload) : type === "event_msg" && payload.type === "item_completed" ? fromTool(fields(payload.item)) : 0;
      if (notes) given[day] = (given[day] ?? 0) + notes;
    },
    result: () => given,
  };
}
