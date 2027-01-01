// What the owner of a session and its agent say to each other (isoplan-app#530), read off the session's
// main transcript line by line as the data layer reads it (data-layer/claude-code.ts): the owner's own
// words and the agent's text, in order. In a multiplayer session that is what the colleague's session is
// passed (relay.ts), and it is how the runner checks the owner really said what the agent says they
// did (owner-said.ts).
//
// Left out: tool calls and their output, thinking, subagents, compaction summaries, interruptions, and
// everything Isoplan, another plugin or Claude Code itself put in the conversation. The one tool that
// counts is the agent's question dialog, where both speak: its questions are the agent's words, and the
// answers picked or written there are the owner's. So is what the owner writes as they turn a tool call
// down ("No, and tell Claude what to do differently"), which Claude Code keeps on the call's result.
//
// Nothing here is written to disk: the last KEPT stay in memory for as long as the session is reported,
// and are read again from the end of its transcript after a restart.

import { isIsoplansOwn } from "./isoplans-own.js";

// A transcript line, read defensively: it is internal to Claude Code, and its shape moves on.
type Line = Record<string, any>;

/** One thing the owner or the agent said. */
export interface Spoken {
  /** The transcript line's own id, with a suffix when the line holds several. */
  id: string;
  from: "owner" | "agent";
  /** When, by this computer's clock. */
  at: string;
  text: string;
  /** In an answer to the agent's question dialog, the owner's own part: `text` may also repeat the question. What was picked comes first, then what was written beside it, on a line of its own. */
  own?: string;
  /** Who sent it isn't known for sure, so it doesn't show what the owner wants (owner-said.ts). */
  isUnproven?: true;
}

/** A session's conversation as far back as memory reaches. */
export interface Conversation {
  /** Oldest first. */
  said: readonly Spoken[];
  /** Something said at or before this moment (ms) may be missing; null when the whole conversation is here. */
  missingUntil: number | null;
}

/** The most kept in memory for one session. */
export const KEPT = 200;

const DIALOG = "AskUserQuestion";

export interface ConversationMemory extends Conversation {
  said: Spoken[];
  /** The agent's dialogs whose answer hasn't come, by call id: only their results are the owner's words. */
  dialogs: Set<string>;
}

/** An empty one; `fromStart` false when the transcript is read from somewhere in its middle. */
export const newConversation = (fromStart: boolean): ConversationMemory => ({ said: [], missingUntil: fromStart ? null : Infinity, dialogs: new Set() });

/** Takes one parsed line of the main transcript. */
export function hear(memory: ConversationMemory, line: Line): void {
  const at = Date.parse(line.timestamp);
  if (!Number.isFinite(at)) return;
  // Read from the middle, it may lack anything from before the first line read.
  if (memory.missingUntil === Infinity) memory.missingUntil = at;
  if (line.isSidechain === true || typeof line.uuid !== "string" || !line.uuid) return;
  const spoken = spokenIn(line, memory.dialogs);
  spoken.forEach((s, i) => {
    const id = spoken.length === 1 ? line.uuid : `${line.uuid}:${i + 1}`;
    if (memory.said.some((other) => other.id === id)) return;
    memory.said.push({ id, at: new Date(at).toISOString(), ...s });
  });
  while (memory.said.length > KEPT) memory.missingUntil = Math.max(memory.missingUntil ?? -Infinity, Date.parse(memory.said.shift()!.at));
}

type Words = Omit<Spoken, "id" | "at">;

function spokenIn(line: Line, dialogs: Set<string>): Words[] {
  if (line.type === "assistant") return agentWords(line, dialogs);
  if (line.type === "attachment") return queued(line.attachment);
  if (line.type !== "user" || line.isMeta || line.isCompactSummary) return [];
  const content = line.message?.content;
  const result = Array.isArray(content) ? content.find((c) => c?.type === "tool_result") : null;
  if (result) {
    const isDialog = dialogs.delete(result.tool_use_id);
    if (isDialog && !result.is_error) return answers(line.toolUseResult);
    return typeof line.userFeedback === "string" && line.userFeedback.trim() ? [{ from: "owner", text: line.userFeedback.trim() }] : [];
  }
  const text = ownerText(line, textOf(content));
  return text ? [{ from: "owner", text }] : [];
}

function agentWords(line: Line, dialogs: Set<string>): Words[] {
  const { content, model } = line.message ?? {};
  // "<synthetic>": a line Claude Code made up itself, such as an API error's.
  if (!Array.isArray(content) || model === "<synthetic>") return [];
  const out: Words[] = [];
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) out.push({ from: "agent", text: block.text.trim() });
    if (block?.type !== "tool_use" || block.name !== DIALOG || typeof block.id !== "string") continue;
    dialogs.add(block.id);
    const questions = Array.isArray(block.input?.questions) ? (block.input.questions as Line[]).map(questionText).filter(Boolean) : [];
    if (questions.length) out.push({ from: "agent", text: questions.join("\n\n") });
  }
  return out;
}

function questionText(q: Line): string {
  if (typeof q?.question !== "string") return "";
  const options = Array.isArray(q.options) ? (q.options as Line[]).filter((o) => typeof o?.label === "string") : [];
  return [q.question, ...options.map((o) => `- ${o.label}${typeof o.description === "string" && o.description ? `: ${o.description}` : ""}`)].join("\n").trim();
}

// What the owner picked or wrote in the dialog. With several questions each answer names its own.
function answers(result: unknown): Words[] {
  const { answers, annotations } = (result && typeof result === "object" ? result : {}) as { answers?: unknown; annotations?: unknown };
  if (!answers || typeof answers !== "object") return [];
  const given = Object.entries(answers as Line).flatMap(([question, answer]) => {
    const note = (annotations as Line | undefined)?.[question]?.notes;
    const own = [answer, note].filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).join("\n");
    return own ? [{ question, own }] : [];
  });
  return given.map(({ question, own }) => (given.length === 1 ? { from: "owner", text: own, own } : { from: "owner", text: `${question}\n${own}`, own }));
}

// What the owner typed while the agent worked: Claude Code keeps it as an attachment, never as a user line too.
function queued(a: Line | undefined): Words[] {
  if (a?.type !== "queued_command" || a.commandMode !== "prompt" || a.isMeta) return [];
  if (a.origin?.kind !== "human" && !sentFromTheFloor(a.origin)) return [];
  const text = typed(textOf(a.prompt));
  return text ? [{ from: "owner", text }] : [];
}

function ownerText(line: Line, text: string): string {
  const { origin } = line;
  if (origin?.kind === "human") return typed(text);
  // Isoplan submits the owner's messages from the floor as theirs, bare; its own notes come in a frame
  // that names the plugin, with what it submitted beside them.
  if (origin?.kind === "plugin") return origin.name === "isoplan" && (origin.asUser === true || (!line.pluginPrompt && !/^The \S+ plugin sent a message/.test(text))) ? fromIsoplan(text) : "";
  if (origin) return "";
  // A session run from the floor (`claude -p`) names no origin: what Isoplan writes there says so itself.
  if (typeof line.entrypoint === "string" && line.entrypoint.startsWith("sdk")) return fromIsoplan(text);
  // Claude Code's own commands (/clear, /model) name none either.
  return command(text) ?? "";
}

const sentFromTheFloor = (origin: Line | undefined) => origin?.kind === "plugin" && origin.name === "isoplan" && origin.asUser === true;

const fromIsoplan = (text: string) => (isIsoplansOwn(text) ? "" : typed(text));

// Claude Code's own records under a person's name: a shell command and its output, an interruption, a note.
// By their own tags, so that a message of the owner's may begin with one (`<RefundButton> must stay disabled`).
const NOT_TYPED = /^\s*(\[Request interrupted by user|<(bash-|local-command-|(task-notification|system-reminder|artifact-content-authored-by-others)[\s>]))/;

const typed = (text: string) => command(text) ?? (NOT_TYPED.test(text) ? "" : text.trim());

// A slash command is kept as its name and arguments in tags: here, as it was typed.
function command(text: string): string | null {
  if (!/^\s*<command-(name|message|args)>/.test(text)) return null;
  const name = /<command-name>\/?([^<]+)<\/command-name>/.exec(text)?.[1]?.trim();
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim();
  return name ? `/${name}${args ? ` ${args}` : ""}` : "";
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.flatMap((c) => (c?.type === "text" && typeof c.text === "string" ? [c.text as string] : [])).join("\n") : "";
}
