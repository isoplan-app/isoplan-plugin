// Who sent a prompt: the person at the keyboard, or a program. Codex runs the same hook, with the same
// fields, for a prompt that another program queued (`codex queue`) or started (`codex exec`, and `codex
// exec resume` of this very session), and the agent can run either in its shell. What a person alone may
// do, such as open the settings menu or confirm a change, asks here first.
//
// Codex writes how each turn began to its own transcript before the hook runs: `user` for what was typed or
// kept for later with Tab, `queue` and `exec` for the other two. A program's prompt always has a turn of its
// own, so one added to a turn that runs is the person's, whoever began that: their answer, say, to an agent
// that Isoplan started. That isn't documented, so a transcript that doesn't say is "unknown", and whoever
// asks decides what that allows.
//
// Some models have a tool, `send_input`, that writes to any agent of the session, and its lead is one: the
// lead can write to itself, which no hook tells from what was typed. Such a call isn't run
// (hook-tool/writes-to-itself.ts). Where one was run all the same, the turn it began names the turn it came
// from, and what it added to a running turn is in the transcript as that call, before the prompt.

import fs from "node:fs/promises";

export type TypedBy = "person" | "program" | "unknown";

const BEGAN_BY: Record<string, TypedBy> = { user: "person", queue: "program", exec: "program" };

// A turn's beginning is near the end of the transcript, but for a prompt added to a long turn.
const TAILS = [2 ** 18, 2 ** 22, 2 ** 26];

/** What a hook says of a prompt: its words, and the thread it was sent to. */
export interface Prompted {
  thread: string;
  text: string;
}

/** Who sent the prompt of the turn `turn` whose hook runs now, by Codex's `transcript`; null for a session that keeps none. */
export const typedBy = (transcript: string | null, turn: string, prompt?: Prompted): Promise<TypedBy> =>
  inTranscript(transcript, turn, ({ by, hasPrompt, wrote }) => (prompt && wrote.some((one) => one.to.includes(prompt.thread) && holds(one.text, prompt.text)) ? "program" : by === "program" && hasPrompt ? "person" : by));

/** Who began the turn `turn`, so who sent the first prompt in it. */
export const beganBy = (transcript: string | null, turn: string): Promise<TypedBy> => inTranscript(transcript, turn, ({ by }) => by);

interface Beginning {
  by: TypedBy;
  /** The agent has been given a prompt in the turn since. */
  hasPrompt: boolean;
  /** What the agent wrote to agents of the session in the turn. */
  wrote: { to: unknown[]; text: string }[];
}

const bare = (text: string) => text.replace(/\s+/g, "");
/** Whether `prompt` is what the agent `wrote`: Codex puts what came in parts on lines of their own there, and together in the prompt. */
export const holds = (wrote: string, prompt: string) => bare(prompt) !== "" && bare(wrote).includes(bare(prompt));

async function inTranscript(transcript: string | null, turn: string, read: (beginning: Beginning) => TypedBy): Promise<TypedBy> {
  if (!transcript || !turn) return "unknown";
  let file: fs.FileHandle;
  try {
    file = await fs.open(transcript, "r");
  } catch {
    return "unknown";
  }
  try {
    const { size } = await file.stat();
    for (const tail of TAILS) {
      const from = Math.max(0, size - tail);
      const bytes = Buffer.alloc(size - from);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, from);
      const beginning = beginningIn(bytes.toString("utf8", 0, bytesRead), turn);
      if (beginning || from === 0) return beginning ? read(beginning) : "unknown";
    }
    return "unknown";
  } catch {
    return "unknown";
  } finally {
    await file.close().catch(() => {});
  }
}

// The newest beginning of `turn` in these lines; null when it isn't among them.
function beginningIn(lines: string, turn: string): Beginning | null {
  let hasPrompt = false;
  const wrote: Beginning["wrote"] = [];
  for (const line of lines.split("\n").reverse()) {
    const [isBeginning, isPrompt, isWritten] = [line.includes('"task_started"'), !hasPrompt && line.includes('"UserMessage"'), line.includes('"send_input"')];
    if ((!isBeginning && !isPrompt && !isWritten) || !line.includes(turn)) continue;
    try {
      const { type, payload } = JSON.parse(line) as { type?: unknown; payload?: { type?: unknown; turn_id?: unknown; item?: { type?: unknown; tool?: unknown; receiver_thread_ids?: unknown; prompt?: unknown }; turn_attribution?: { turn_trigger?: unknown; parent_turn_id?: unknown } } };
      // The model's own words are in the transcript too, inside lines of other kinds.
      if (type !== "event_msg" || payload?.turn_id !== turn) continue;
      const { item, turn_attribution: attribution } = payload;
      if (payload.type === "item_completed" && item?.type === "UserMessage") hasPrompt = true;
      if (payload.type === "item_completed" && item?.type === "CollabAgentToolCall" && item.tool === "send_input" && Array.isArray(item.receiver_thread_ids) && typeof item.prompt === "string") wrote.push({ to: item.receiver_thread_ids, text: item.prompt });
      if (payload.type === "task_started") return { by: attribution?.parent_turn_id ? "program" : (BEGAN_BY[String(attribution?.turn_trigger)] ?? "unknown"), hasPrompt, wrote };
    } catch {
      // Cut off at the start of the tail.
    }
  }
  return null;
}
