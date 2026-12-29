// One line of a Claude Code transcript, as it counts. The lines that count are:
//
// - `assistant`: a reply, one line per block of it, each with the reply's id and all its usage so
//   far. A reply counts once, on the day of its first line, so one that runs past midnight stays
//   whole. Its Edit and Write calls and shell commands say which files it edited.
// - `user` with the result of such a call: the files were edited, unless it was refused or failed.
// - `user` with a Skill call's result: the skill was used, unless the call failed.
// - `user` with a typed `/skill`, which makes no Skill call.
// - `attachment` with the notes a hook gave the agent: Isoplan's possible conflicts are among them.
//
// A session continued in a new file starts there with a copy of its last lines, ids and all; `seen`
// says which file had a line first, and only that one counts it.

import { createHash } from "node:crypto";
import { isAbsolute, join } from "../../data-layer/git.js";
import { shellFiles } from "../../data-layer/shell-writes.js";
import { localDay } from "../day.js";
import type { Day } from "../types.js";
import type { Cursor, SessionDay, SessionState, TokenCounts } from "./state.js";

/** How the office server's conflict notes start (live.ts there); the plugin gives them to the agent as they are. */
export const CONFLICT_NOTE = "Possible conflict: ";

/** The entrypoints of a run a script started: `claude -p` and the Agent SDK. */
const SCRIPT = /^sdk-/;

export interface FoldContext {
  /** The session the transcript belongs to. */
  id: string;
  session: SessionState;
  cursor: Cursor;
  lead: boolean;
  /** Which session had a reply, typed skill or note first, by its short hash: every session's here. */
  seen: Map<string, string>;
  touchedTools: readonly string[];
  shellTools: readonly string[];
  home: string;
  isDir: (path: string) => boolean;
  /** A file its agents edited, by its absolute path. */
  edited: (file: string, day: Day) => void;
  /** Asked once, of the first folder a line names: false for a session of Isoplan's own, which isn't read further. */
  folder?: (cwd: string) => boolean;
}

/** What became of a line: `unknown`, with its day if it names one, for a reply in a shape this doesn't know. */
export type Folded = "read" | "own" | { unknown: Day | null };

// The line's own text is searched before it is parsed, since most lines (a hook's output, a file's
// contents) count for nothing. Inside a string the quotes are escaped, so these match only keys.
const ASSISTANT = Buffer.from('"type":"assistant"');
const HOOK_NOTE = Buffer.from('"hook_additional_context"');
const TYPED = Buffer.from("<command-message>");
const RESULT = Buffer.from('"tool_result"');
const CWD = Buffer.from('"cwd":');

type Json = Record<string, any>;

export function foldLine(line: Buffer, c: FoldContext): Folded {
  const awaited = (c.cursor.skillCalls || c.cursor.editCalls) && line.includes(RESULT);
  if (!awaited && !line.includes(ASSISTANT) && !line.includes(HOOK_NOTE) && !line.includes(TYPED) && !(c.folder && line.includes(CWD))) return "read";
  let ev: Json;
  try {
    ev = JSON.parse(line.toString("utf8"));
  } catch {
    return "read"; // broken off by a crash, with the next line written after it
  }
  if (!ev || typeof ev !== "object") return "read";
  if (c.folder && typeof ev.cwd === "string" && ev.cwd) {
    if (!c.folder(ev.cwd)) return "own";
    delete c.folder;
  }
  const at = Date.parse(ev.timestamp);
  if (ev.type === "assistant") return foldReply(ev, at, c);
  if (!Number.isFinite(at)) return "read";
  const again = c.cursor.countedUpTo !== undefined && at <= c.cursor.countedUpTo;
  if (ev.type === "user") {
    skillResults(ev, c);
    editResults(ev, c);
    const typed = typedSkill(ev);
    if (typed && !again && first(ev.uuid, c)) add((day(c, localDay(at)).skills ??= {}), typed, 1);
  } else if (ev.type === "attachment" && ev.attachment?.type === "hook_additional_context" && Array.isArray(ev.attachment.content)) {
    const notes = ev.attachment.content.filter((t: unknown) => typeof t === "string" && t.startsWith(CONFLICT_NOTE)).length;
    if (notes && !again && first(ev.uuid, c)) day(c, localDay(at)).conflicts = (day(c, localDay(at)).conflicts ?? 0) + notes;
  }
  if (at > c.cursor.lastAt) c.cursor.lastAt = at;
  return "read";
}

function foldReply(ev: Json, at: number, c: FoldContext): Folded {
  const m = ev.message as Json | undefined;
  // A line Claude Code made up itself (an error, an interruption) is no reply.
  if (typeof m?.model === "string" && m.model.startsWith("<")) return "read";
  const counts = countsOf(m?.usage);
  if (!m || typeof m.id !== "string" || !m.id || !counts || !Number.isFinite(at)) return { unknown: Number.isFinite(at) ? localDay(at) : null };
  const { cursor, session } = c;
  const model = typeof m.model === "string" && m.model ? m.model : "unknown";
  const newest = cursor.reply?.id === m.id ? cursor.reply : null;
  if (newest) {
    addTokens(day(c, newest.day), newest.model, counts.map((n, i) => n - newest.counts[i]!) as TokenCounts);
    newest.counts = counts;
  } else {
    if (cursor.countedUpTo !== undefined && at <= cursor.countedUpTo) return "read";
    if (!first(m.id, c, counts.some((n) => n > 0))) return "read";
    const on = day(c, localDay(at));
    const itsFirst = !cursor.reply && !session.returned;
    cursor.reply = { id: m.id, day: localDay(at), model, counts };
    addTokens(on, model, counts);
    on.replied = true;
    if (itsFirst && !c.lead) on.subagents = (on.subagents ?? 0) + 1;
    if (itsFirst && c.lead) on.started = true;
  }
  if (c.lead && !SCRIPT.test(typeof ev.entrypoint === "string" ? ev.entrypoint : "")) session.person = true;
  if (cursor.countedUpTo !== undefined && at <= cursor.countedUpTo) return "read";
  if (at > cursor.lastAt) cursor.lastAt = at;
  if (Array.isArray(m.content)) for (const block of m.content) if (block?.type === "tool_use") foldCall(block, typeof ev.cwd === "string" ? ev.cwd : null, localDay(at), c);
  return "read";
}

function foldCall(call: Json, cwd: string | null, on: Day, c: FoldContext): void {
  const input = (call.input ?? {}) as Json;
  if (call.name === "Skill" && typeof input.skill === "string" && input.skill && typeof call.id === "string") {
    (c.cursor.skillCalls ??= {})[call.id] = { day: on, skill: input.skill.replace(/^\//, "") };
  }
  if (typeof call.id !== "string") return;
  if (c.touchedTools.includes(call.name)) {
    const file = input.file_path ?? input.notebook_path;
    if (typeof file === "string" && file && (cwd || isAbsolute(file))) (c.cursor.editCalls ??= {})[call.id] = { day: on, files: [cwd ? join(cwd, file) : file] };
  } else if (c.shellTools.includes(call.name) && typeof input.command === "string") {
    const files = shellFiles(input.command, cwd, { powershell: call.name === "PowerShell", home: c.home, isDir: c.isDir }).writes;
    if (files.length) (c.cursor.editCalls ??= {})[call.id] = { day: on, files, shell: true };
  }
}

// How Claude Code starts the result of a command that ran and failed. A refused one has no exit code.
const RAN = /^\s*(<error>)?\s*Exit code \d/;

// An edit counts once its result is there, on the day of the call, unless the result is an error: it was
// refused or failed. A command that ran and failed may have written its files first, so it still counts.
function editResults(ev: Json, c: FoldContext): void {
  const calls = c.cursor.editCalls;
  if (!calls || !Array.isArray(ev.message?.content)) return;
  for (const block of ev.message.content) {
    const call = block?.type === "tool_result" && Object.hasOwn(calls, block.tool_use_id) ? calls[block.tool_use_id] : undefined;
    if (!call) continue;
    delete calls[block.tool_use_id];
    if (block.is_error !== true || (call.shell && RAN.test(textOf(block.content)))) for (const file of call.files) c.edited(file, call.day);
  }
  if (!Object.keys(calls).length) delete c.cursor.editCalls;
}

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) && typeof content[0]?.text === "string" ? content[0].text : "");

// A Skill call counts once its result is there and isn't an error, on the day of the call.
function skillResults(ev: Json, c: FoldContext): void {
  const calls = c.cursor.skillCalls;
  if (!calls || !Array.isArray(ev.message?.content)) return;
  for (const block of ev.message.content) {
    const call = block?.type === "tool_result" && Object.hasOwn(calls, block.tool_use_id) ? calls[block.tool_use_id] : undefined;
    if (!call) continue;
    delete calls[block.tool_use_id];
    if (block.is_error !== true) add((day(c, call.day).skills ??= {}), call.skill, 1);
  }
  if (!Object.keys(calls).length) delete c.cursor.skillCalls;
}

// A skill the person typed: its line starts with the message, then its name after a "/". A built-in
// command (/model) starts with the name, and a skill Claude Code put in itself has no "/".
function typedSkill(ev: Json): string | null {
  const text = ev.message?.content;
  if (typeof text !== "string" || !text.startsWith("<command-message>") || (ev.origin !== undefined && ev.origin?.kind !== "human")) return null;
  return /<command-name>\/([^<]+)<\/command-name>/.exec(text)?.[1]?.trim() || null;
}

// Whether this is the first time any session's lead had the line `id`. A subagent's transcript is never
// repeated. A copy can come with its usage left out, and be read before its original: it isn't kept
// (`keep`), so the original still counts.
function first(id: unknown, c: FoldContext, keep = true): boolean {
  if (!c.lead || typeof id !== "string") return true;
  const hash = createHash("sha256").update(id).digest("base64url").slice(0, 10);
  const had = c.seen.get(hash);
  if (had === undefined) {
    if (!keep) return true;
    c.seen.set(hash, c.id);
    c.cursor.seen = c.cursor.seen ? `${c.cursor.seen} ${hash}` : hash;
    return true;
  }
  if (had !== c.id && !c.session.sameAs?.includes(had)) (c.session.sameAs ??= []).push(had);
  return false;
}

function countsOf(usage: unknown): TokenCounts | null {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Json;
  const n = (key: string) => (Number.isSafeInteger(u[key]) && u[key] > 0 ? (u[key] as number) : 0);
  if (!Number.isFinite(u.input_tokens) || !Number.isFinite(u.output_tokens)) return null;
  return [n("output_tokens"), n("input_tokens") + n("cache_creation_input_tokens"), n("cache_read_input_tokens")];
}

const day = (c: FoldContext, on: Day): SessionDay => (c.session.days[on] ??= {});

function add(counts: Record<string, number>, key: string, n: number): void {
  counts[key] = (Object.hasOwn(counts, key) ? counts[key]! : 0) + n;
}

function addTokens(on: SessionDay, model: string, counts: TokenCounts): void {
  const sum = ((on.tokens ??= {})[model] ??= [0, 0, 0]);
  counts.forEach((n, i) => (sum[i] = Math.max(0, sum[i]! + n)));
}
