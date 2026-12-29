// Which lines of a file are its own thread's work. An older fork, and a subagent given its parent's history, start with
// copies of the other thread's lines, written anew with the time of the copy: counting those would count the parent
// twice. Thread and turn ids are UUIDv7, which begin with the time they were made, so the first turn made after the
// thread itself is its own. With no such turn, nothing in the file is known to be its own.
//
// The Codex app can also bring in sessions of other agents, Claude Code's among them. Those turns are named
// `external-import-turn-<n>`, and that agent's own count has them already.

import type { Head } from "./session-head.js";
import { text, type Entry } from "./values.js";

const IMPORTED = /^external-import-turn-/;

export interface OwnLines {
  /** Whether `entry` is this thread's own; to be asked of every line after the first, in order. */
  isOwn(entry: Entry): boolean;
  /** The turn the last line asked about belongs to. */
  turn(): string | null;
}

export function ownLines(head: Head): OwnLines {
  let copied = head.mayCopy || head.ownFrom !== null;
  let turn: string | null = null;
  const madeAt = timeInId(head.id);
  return {
    isOwn(entry) {
      if (entry.type === "session_meta" && entry.payload.id !== head.id) copied = true;
      const startsTurn = entry.type === "turn_context" || entry.payload.type === "task_started" || entry.payload.type === "turn_started";
      if (startsTurn) turn = text(entry.payload.turn_id) ?? turn;
      if (copied) {
        const turnAt = startsTurn && turn ? timeInId(turn) : null;
        const isLater = turnAt !== null && madeAt !== null && turnAt >= madeAt;
        copied = !(isLater || (head.ownFrom !== null && entry.ordinal !== null && entry.ordinal >= head.ownFrom));
      }
      return !copied && !(turn && IMPORTED.test(turn));
    },
    turn: () => turn,
  };
}

/** When a UUIDv7 was made, in milliseconds; null for any other id. */
function timeInId(id: string): number | null {
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-/i.exec(id);
  return match ? parseInt(match[1]! + match[2]!, 16) : null;
}
