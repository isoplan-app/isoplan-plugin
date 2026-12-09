// What an employee creation suggestion saw (isoplan-app#458, ADR 0015), for the agent its click starts:
// `what-the-suggestion-saw.md`, written into the builder session's own folder, so reading it raises no
// permission prompt. It stays on this computer; what the agent puts in the job is checked as any
// change it makes (builder-tools.ts).
//
// - Each session the suggestion kept, newest first, from Claude Code's transcript of it: each prompt
//   its person gave, and the agent's final reply to it. A slash command is shown as it was typed.
//   Skill and command text Claude Code put in for them, subagents' lines and tool results are left out.
// - Each text is cut at MAX_TEXT_LENGTH characters, and the file stops at MAX_FILE_LENGTH, leaving
//   the oldest sessions out. A session whose transcript is gone says so.

import fs from "node:fs/promises";
import path from "node:path";
import { transcriptOf } from "./session.js";

export const WHAT_THE_SUGGESTION_SAW = "what-the-suggestion-saw.md";
const MAX_TEXT_LENGTH = 4000;
const MAX_FILE_LENGTH = 200_000;

interface Turn {
  prompt: string;
  reply: string;
}

const cut = (text: string) => (text.length <= MAX_TEXT_LENGTH ? text : text.slice(0, MAX_TEXT_LENGTH - 1) + "…");

// A user line's prompt as its person typed it: a slash command as `/name args`; empty for anything else.
function promptOf(content: unknown): string {
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text as string).join("\n") : "";
  const command = /<command-name>\s*([^<]*?)\s*<\/command-name>/.exec(text);
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim();
    return `${command[1]!.startsWith("/") ? "" : "/"}${command[1]}${args ? ` ${args}` : ""}`;
  }
  if (/^\s*<(command-|local-command-)/.test(text)) return "";
  return text.trim();
}

const replyOf = (content: unknown): string =>
  (typeof content === "string" ? content : Array.isArray(content) ? content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text as string).join("\n") : "").trim();

/** Each prompt of a transcript with the agent's final reply to it. */
export function turnsOf(transcript: string): Turn[] {
  const turns: Turn[] = [];
  for (const line of transcript.split("\n")) {
    let e: { type?: string; isMeta?: boolean; isSidechain?: boolean; message?: { content?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.isSidechain === true || e.isMeta === true) continue;
    if (e.type === "user") {
      const prompt = promptOf(e.message?.content);
      if (prompt) turns.push({ prompt: cut(prompt), reply: "" });
    } else if (e.type === "assistant" && turns.length) {
      const reply = replyOf(e.message?.content);
      if (reply) turns.at(-1)!.reply = cut(reply);
    }
  }
  return turns;
}

/** Writes what the suggestion saw of `sessions` (bare session ids, newest first) into `folder`: the file's path. */
export async function writeWhatTheSuggestionSaw(claudeDir: string, folder: string, sessions: readonly string[], about: string): Promise<string> {
  let text = `# What the suggestion saw\n\n${about}\n\nThe sessions it saw follow, newest first: each prompt given in them, and the agent's final reply to it.\n`;
  for (const [i, session] of sessions.entries()) {
    const file = await transcriptOf(claudeDir, "", session);
    const transcript = file ? await fs.readFile(file, "utf8").catch(() => null) : null;
    const turns = transcript === null ? null : turnsOf(transcript);
    const part = `\n## Session ${i + 1} of ${sessions.length}\n\n${
      turns === null ? "Its transcript is no longer on this computer.\n" : turns.length ? turns.map((t) => `### Prompt\n\n${t.prompt}\n\n### Final reply\n\n${t.reply || "(none)"}\n`).join("\n") : "It has no prompts.\n"
    }`;
    if (text.length + part.length > MAX_FILE_LENGTH) {
      text += `\nThe ${sessions.length - i} oldest sessions are left out: this file holds at most ${MAX_FILE_LENGTH} characters.\n`;
      break;
    }
    text += part;
  }
  const written = path.join(folder, WHAT_THE_SUGGESTION_SAW);
  await fs.writeFile(written, text);
  return written;
}
