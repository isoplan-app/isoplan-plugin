// What Codex itself says of a session, asked through its interface: which session it was forked from, and
// what was said in it, also in the middle of a turn. Codex's hooks carry neither.
//
// It needs a session's id alone, and works for one in any window, open or not, and for one that was
// never told to Isoplan. Nothing here fails: when Codex can't be asked, the answer says so in words, and
// whoever asked takes what it has without. The words stay in memory, and are kept by nobody here.

import { createHash } from "node:crypto";
import type { CodexRecord } from "../../runner/codex-record.js";
import { isObject } from "../mcp/json-rpc.js";
import { holds } from "../prompt/typed-by.js";
import { openAppServer, type AppServer } from "./app-server.js";
import { NoAnswer } from "./calls.js";

/** Codex couldn't be asked, or didn't say: why, for the log. */
export interface CannotBeAsked {
  problem: string;
}

/** One thing said in a session. */
export interface Said {
  /** The same each time it is read, and nothing else's in the session; at most 100 characters, the most an office takes. */
  id: string;
  /** `person` for every prompt, also one that a program queued or that Isoplan's own words came with. */
  by: "person" | "agent";
  /** When, in ms; null where Codex kept no time of it. */
  at: number | null;
  /** Of a question too, which Codex writes out with its choices. */
  text: string;
  /** Codex doesn't say that a prompt came from a window of its. */
  isUnsigned?: true;
  /** What the agent asks its person here, while it works on. */
  questions?: { title: string; options: string[] }[];
}

/** One turn, with all that was said in it, in order, but not what the session's own agent wrote to it (prompt/typed-by.ts). Whether it still runs isn't told: Codex says of a turn in another program's window that it was interrupted, while it runs. */
export interface Turn {
  id: string;
  said: Said[];
}

export interface NewestTurns {
  /** Oldest first. */
  turns: Turn[];
  /** The session has turns from before these. */
  hasEarlier: boolean;
}

export interface SessionReader {
  /** The session that `session` was forked from, by their bare ids; null for one that is no fork. */
  forkedFrom(session: string): Promise<{ from: string | null } | CannotBeAsked>;
  /** The newest `count` turns of the session. */
  newestTurns(session: string, count: number): Promise<NewestTurns | CannotBeAsked>;
  /** Ends the Codex it asks, if one runs. It is started again by the next question. */
  stop(): void;
}

export interface SessionReaderOptions {
  /** How to run Codex; null while that isn't known on this computer (runner/codex-record.ts). */
  codex(): Promise<CodexRecord | null>;
  /** How long one question may take, the start of Codex included. */
  timeoutMs?: number;
  /** How long Codex is kept after a question, for the next: its start takes far longer than an answer. Not for good, since a program that runs can't be updated on Windows. */
  idleMs?: number;
}

const TIMEOUT_MS = 10_000;
const IDLE_MS = 30_000;

export function createSessionReader({ codex, timeoutMs = TIMEOUT_MS, idleMs = IDLE_MS }: SessionReaderOptions): SessionReader {
  let server: AppServer | null = null;
  let idle: NodeJS.Timeout | undefined;
  let asking = 0;

  const stop = () => {
    clearTimeout(idle);
    void server?.close();
    server = null;
  };

  /** What `read` makes of the answer; undefined when it isn't in the form expected. */
  async function ask<T extends object>(method: string, params: object, read: (answer: Record<string, unknown>) => T | undefined): Promise<T | CannotBeAsked> {
    const record = await codex().catch(() => null);
    if (!record) return { problem: "Isoplan doesn't know where Codex is on this computer" };
    clearTimeout(idle);
    asking++;
    let used: AppServer | null = null;
    try {
      if (!server?.isOpen()) server = openAppServer(record, timeoutMs);
      used = server;
      const answer = await used.call<unknown>(method, params);
      return (isObject(answer) ? read(answer) : undefined) ?? { problem: `${method}: Codex answered something else` };
    } catch (err) {
      // One that doesn't answer isn't asked again.
      if (err instanceof NoAnswer && used === server) stop();
      return { problem: (err as Error).message };
    } finally {
      if (!--asking) idle = setTimeout(stop, idleMs).unref();
    }
  }

  return {
    forkedFrom: (session) =>
      ask("thread/read", { threadId: session, includeTurns: false }, ({ thread }) => {
        const from = isObject(thread) ? thread.forkedFromId : undefined;
        return from === null || (typeof from === "string" && from) ? { from } : undefined;
      }),
    newestTurns: (session, count) =>
      // Without `itemsView` it leaves out what the agent said between its tool calls.
      ask("thread/turns/list", { threadId: session, limit: count, sortDirection: "desc", itemsView: "full" }, ({ data, nextCursor }) => (Array.isArray(data) ? { turns: data.filter(isObject).map((turn) => turnOf(session, turn)).reverse(), hasEarlier: typeof nextCursor === "string" } : undefined)),
    stop,
  };
}

function turnOf(session: string, { id, items: listed }: Record<string, unknown>): Turn {
  const items = Array.isArray(listed) ? listed.filter(isObject) : [];
  const wrote = items.flatMap(({ type, tool, receiverThreadIds: to, prompt }) => (type === "collabAgentToolCall" && tool === "sendInput" && Array.isArray(to) && to.includes(session) && typeof prompt === "string" ? [prompt] : []));
  return { id: String(id), said: items.flatMap(saidIn).filter(({ isUnsigned, text }) => !isUnsigned || !wrote.some((prompt) => holds(prompt, text))) };
}


function saidIn(item: Record<string, unknown>): Said[] {
  const by = item.type === "userMessage" ? "person" : item.type === "agentMessage" ? "agent" : null;
  if (!by || typeof item.id !== "string") return [];
  const text = by === "person" ? typedIn(item.content) : typeof item.text === "string" ? item.text : "";
  const questions = by === "agent" ? questionsIn(item.questions) : [];
  if (!text.trim() && !questions.length) return [];
  const at = [item.completedAtMs, item.startedAtMs].find((time) => typeof time === "number") ?? null;
  return [{ id: shortId(item.id), by, at: at as number | null, text, ...(by === "person" && item.clientId === null && { isUnsigned: true as const }), ...(questions.length && { questions }) }];
}

const questionsIn = (asked: unknown): NonNullable<Said["questions"]> =>
  (Array.isArray(asked) ? asked.filter(isObject) : []).flatMap(({ title, options }) => (typeof title === "string" && title ? [{ title, options: Array.isArray(options) ? options.filter((option) => typeof option === "string") : [] }] : []));

/** A prompt's own words: a picture or a file named beside them isn't text. */
const typedIn = (content: unknown): string =>
  (Array.isArray(content) ? content.filter(isObject) : [])
    .flatMap(({ type, text }) => (type === "text" && typeof text === "string" ? [text] : []))
    .join("\n");

const MAX_ID = 100;
/** The agent's messages have the ids their model's provider gave them, of any length. */
const shortId = (id: string): string => (id.length <= MAX_ID ? id : `sha256-${createHash("sha256").update(id).digest("hex")}`);
