// The script a session's hooks module runs for what its agent says about a conflict with another agent
// (isoplan-app#490):
//
//   node dist/conflict.js --session <id> --cwd <folder>      a ConflictRequest (request.ts) as JSON on stdin
//
// It goes to the machine's runner over its pipe (src/pipe), which reads the lines from the session's own
// file and sends them (agree.ts). It prints what the agent is told, and exits 0, or 2 when nothing was
// sent. What was asked is never printed or logged.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { claudePaths } from "../data-layer/identity.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type Told } from "../pipe/pipe.js";
import { isConflictRequest, NOT_CONNECTED, type PipeConflict } from "./request.js";

export const NOT_RUNNING = NOT_CONNECTED;

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};

/** What the script prints, and its exit code: 2 when nothing was sent. */
export async function runConflict(argv: string[], stdin: string, claudeDir = claudePaths(process.env, os.homedir()).dir): Promise<{ text: string; code: 0 | 2 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  if (!session || !cwd) return { text: "usage: conflict.js --session <id> --cwd <folder>, with the request as JSON on stdin", code: 2 };
  let request: unknown;
  try {
    request = JSON.parse(stdin);
  } catch {
    request = null;
  }
  if (!isConflictRequest(request)) return { text: "What came on stdin wasn't a request.", code: 2 };
  const info = await readPipeInfo(claudeDir).catch(() => null);
  if (!info) return { text: NOT_RUNNING, code: 2 };
  let said: Told | null = null;
  const socket = await openPipe(info, (value) => {
    const answer = value as Partial<PipeAnswer>;
    if (answer?.type === "answer" && typeof answer.text === "string") said = { text: answer.text, ...(answer.failed && { failed: true as const }) };
  }).catch(() => null);
  if (!socket) return { text: NOT_RUNNING, code: 2 };
  await new Promise<void>((resolve) => {
    socket.on("close", () => resolve());
    writeLine(socket, { type: "conflict", v: 1, token: info.token, session, cwd, request } satisfies PipeConflict);
  });
  // Set in the pipe's callback, which TypeScript doesn't follow.
  const told = said as Told | null;
  // A runner that stopped meanwhile may have sent it: the office takes a call's id once, so nothing is lost by saying it again.
  return told ? { text: told.text, code: told.failed ? 2 : 0 } : { text: NOT_RUNNING, code: 2 };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// Run as dist/conflict.js, it asks and prints; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const { text, code } = await runConflict(process.argv.slice(2), await readStdin());
  if (text) process.stdout.write(text + "\n");
  process.exit(code);
}
