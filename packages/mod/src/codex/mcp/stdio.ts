// The MCP server's two pipes: a message a line in on stdin and out on stdout, which is Codex's alone, so
// anything else written there would be a broken message.
//
// It never stops on an error. Codex doesn't start a server again within a session: every hook after its
// end would show the person that it failed, and the footer would be gone. It stops when Codex closes
// stdin, which is when the session has ended.

import type { Readable, Writable } from "node:stream";

export interface StdioOptions {
  stdin?: Readable;
  stdout?: Writable;
  onMessage(message: unknown): void;
  /** Codex has gone: the last thing said. */
  onEnd(): void;
  log(text: string): void;
}

/** Reads messages from stdin; answers what sends one to stdout. */
export function openStdio({ stdin = process.stdin, stdout = process.stdout, onMessage, onEnd, log }: StdioOptions): (message: object) => void {
  let isOpen = true;
  const end = () => {
    if (!isOpen) return;
    isOpen = false;
    onEnd();
  };
  let buffer = "";
  stdin.setEncoding("utf8");
  stdin.on("data", (piece: string) => {
    buffer += piece;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        log(`Codex sent a line that isn't JSON: ${line.length} characters`);
        continue;
      }
      try {
        onMessage(message);
      } catch (err) {
        log(`a message from Codex couldn't be taken: ${String((err as Error)?.stack ?? err)}`);
      }
    }
  });
  stdin.on("end", end).on("close", end).on("error", end);
  stdout.on("error", end);
  return (message) => {
    if (isOpen) stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  };
}

/** Keeps the process going through any error nothing else caught, and stdout Codex's alone. */
export function neverStop(log: (text: string) => void): void {
  const caught = (err: unknown) => log(`something went wrong: ${String((err as Error)?.stack ?? err)}`);
  process.on("uncaughtException", caught).on("unhandledRejection", caught);
  console.log = console.info = console.debug = console.error;
}
