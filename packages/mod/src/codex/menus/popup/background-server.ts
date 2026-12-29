// Codex's background server, which holds the sessions of every Codex window opened as usual (one opened
// with --no-daemon, or with a setting on its command line, holds its own). It is asked over `codex
// app-server proxy`, hidden. Codex calls this interface experimental, so all that Isoplan asks of it is
// here, and whoever uses it does without when it fails.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { CodexRecord } from "../../../runner/codex-record.js";
import { createCalls } from "../../interface/calls.js";
import { openWebSocket } from "./websocket.js";

/** An open session, as far as it is known there. */
export interface OpenSession {
  folder: string;
  /** Nothing was ever asked of it. */
  isUnused: boolean;
  /** A subagent's thread. */
  isSubagents: boolean;
}

export interface BackgroundServer {
  /** The threads it holds, a window's or not. */
  threads(): Promise<string[]>;
  /** Null for one it can't read, as one Codex keeps nothing of: its own, to find a session a name. */
  session(thread: string): Promise<OpenSession | null>;
  /** Has the thread's own Isoplan run its tool `tool`, for as long as that takes: its text. */
  callIsoplan(thread: string, tool: string, args: object): Promise<string>;
  /** Sends `text` to the session as a prompt. */
  prompt(thread: string, text: string): Promise<void>;
  isOpen(): boolean;
  close(): void;
}

/**
 * Since when the socket it listens on, by Codex's own source, is there; null when it isn't. It is while
 * the server runs, and after one that was cut off, until the next puts its own there. Looked up in its
 * folder, as Windows lets nobody ask about a socket itself.
 */
export function serverSince({ home }: CodexRecord): number | null {
  const folder = path.join(home, "app-server-control");
  try {
    return fs.readdirSync(folder).includes("app-server-control.sock") ? fs.statSync(folder).mtimeMs : null;
  } catch {
    return null;
  }
}

const ANSWER_MS = 20_000;

export async function openBackgroundServer({ command, home }: CodexRecord): Promise<BackgroundServer> {
  const [program, ...before] = command;
  const proxy = spawn(program!, [...before, "app-server", "proxy"], { env: { ...process.env, CODEX_HOME: home }, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  let socket: { send(text: string): void } | null = null;
  const { call, begin, heard, ended, isOpen } = createCalls((text) => socket?.send(text), ANSWER_MS);
  proxy.on("error", ended).on("close", ended);
  try {
    socket = await Promise.race([openWebSocket(proxy.stdout, proxy.stdin, heard), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("it didn't answer")), ANSWER_MS).unref())]);
    await begin();
    return {
      threads: async () => (await call<{ data: string[] }>("thread/loaded/list", {})).data,
      async session(threadId) {
        const read = await call<{ thread: { cwd: string; parentThreadId: string | null; turns: unknown[] } }>("thread/read", { threadId, includeTurns: true }).catch(() => null);
        if (!read) return null;
        const { thread } = read;
        return { folder: thread.cwd, isUnused: thread.turns.length === 0, isSubagents: !!thread.parentThreadId };
      },
      async callIsoplan(threadId, tool, args) {
        const { content } = await call<{ content: { text?: string }[] }>("mcpServer/tool/call", { threadId, server: "isoplan", tool, arguments: args }, null);
        return content.map(({ text = "" }) => text).join("");
      },
      prompt: async (threadId, text) => void (await call("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }] })),
      isOpen,
      close: () => void proxy.kill(),
    };
  } catch (err) {
    proxy.kill();
    throw err;
  }
}
