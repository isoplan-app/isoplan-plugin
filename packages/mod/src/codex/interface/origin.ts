// Which sessions a Codex session began as a copy of: a `/fork`, or the side chat beside a session, holds
// the whole conversation of the one it was made from, and that one's of the one before it. Whoever may
// not see the first may not see the copy either (multiplayer/forks.ts).
//
// The session's own file names the one it was made from in its first line, and is there by the time Codex
// says that the session starts; what came before that one, which Isoplan may never have heard of, is
// asked of Codex (session-reader.ts). A session is a fork when its file or Codex's own hook says so. Only
// for one of those does it matter that its origin can't be read: any other session is an ordinary one.

import fs from "node:fs/promises";
import type { ForkedFrom } from "../../data-layer/agent-events/event.js";
import { headOf } from "../../usage/codex/session-head.js";
import { entryOf } from "../../usage/codex/values.js";
import type { SessionReader } from "./session-reader.js";

export interface SessionStarting {
  /** Codex's file of the session, by its hook; null for one it names none of. */
  transcript: string | null;
  /** The hook said that it starts as a fork. */
  saysFork: boolean;
}

/** Null for a session that is no fork. Never fails. */
export type OriginOf = (session: string, starting: SessionStarting) => Promise<ForkedFrom | null>;

/** A session's first hook waits for this and then for Isoplan's app (`codexHookAnswerSeconds`), and Codex gives it ten seconds in all. */
const WITHIN_MS = 1500;

export function createOriginOf(reader: Pick<SessionReader, "forkedFrom">, { withinMs = WITHIN_MS } = {}): OriginOf {
  return async (session, { transcript, saysFork }) => {
    const first = transcript === null ? null : await forkedFromBy(transcript);
    if (!first && !saysFork) return null;
    const sessions: string[] = first ? [first] : [];
    /** Whether it came to a session that is no fork. */
    const goBack = async (): Promise<boolean> => {
      for (;;) {
        const read = await reader.forkedFrom(sessions[0] ?? session);
        if ("problem" in read) return false;
        if (read.from === null) return sessions.length > 0;
        if (sessions.includes(read.from) || read.from === session) return true;
        sessions.unshift(read.from);
      }
    };
    let timer: NodeJS.Timeout | undefined;
    const isAll = await Promise.race([goBack().catch(() => false), new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), withinMs)))]);
    clearTimeout(timer);
    return { sessions: [...sessions], isAll };
  };
}

/** The session that the one with this file was forked from, by the file's first line; null when it names none, or can't be read. */
async function forkedFromBy(transcript: string): Promise<string | null> {
  try {
    return headOf(entryOf(JSON.parse(await firstLine(transcript)))).forkedFrom;
  } catch {
    // Not there yet, or in a form unknown here.
    return null;
  }
}

/** It has Codex's instructions to the model in it, some tens of thousands of characters. */
const PIECE = 2 ** 16;
const LINE_MAX = 2 ** 23;

async function firstLine(file: string): Promise<string> {
  const handle = await fs.open(file, "r");
  try {
    const read: Buffer[] = [];
    for (let at = 0; at < LINE_MAX; ) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(PIECE), 0, PIECE, at);
      const end = buffer.subarray(0, bytesRead).indexOf("\n");
      read.push(buffer.subarray(0, end < 0 ? bytesRead : end));
      if (end >= 0 || !bytesRead) break;
      at += bytesRead;
    }
    return Buffer.concat(read).toString("utf8");
  } finally {
    await handle.close();
  }
}
