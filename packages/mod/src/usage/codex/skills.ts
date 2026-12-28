// The skills the person picked: Codex puts each one's text in the session as a message of its own,
// `<skill><name>…</name>…`. One the model opens by itself isn't in the file as such, and isn't counted.

import type { Day } from "../types.js";
import { fields, type Entry } from "./values.js";

const PICKED = "skills.selected_skill_instructions";
const NAME = /^\s*<skill>\s*<name>([^<\r\n]{1,200})<\/name>/;

export function skillsOf() {
  const used: Record<Day, Record<string, number>> = {};
  return {
    see({ type, payload, day }: Entry): void {
      if (type !== "response_item" || payload.type !== "message" || payload.role !== "user" || !Array.isArray(payload.content) || !day) return;
      // Newer versions say what each part of a message is, so one the person typed in the same form isn't taken for it.
      const kinds = fields(payload.internal_chat_message_metadata_passthrough).content_item_kinds;
      payload.content.forEach((part, i) => {
        if (Array.isArray(kinds) && kinds[i] !== PICKED) return;
        const name = NAME.exec(String(fields(part).text ?? ""))?.[1]?.trim();
        if (!name) return;
        const today = (used[day] ??= {});
        today[name] = (Object.hasOwn(today, name) ? today[name]! : 0) + 1;
      });
    },
    result: () => used,
  };
}
