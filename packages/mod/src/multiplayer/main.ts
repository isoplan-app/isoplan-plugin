// The script a session's hooks module runs for what it asks about a multiplayer session (isoplan-app#530):
//
//   node dist/multiplayer.js --session <id> --cwd <folder>      a MultiplayerRequest (request.ts) as JSON on stdin
//
// It goes to the machine's runner over its pipe (src/pipe), which checks it for secrets and sends it to
// the office as this session (send.ts). It prints what the agent is told, or for a request of the person's
// own what they are, and exits 0, 2 when it wasn't done, 3 for an outcome, an invitation or an end that waits
// on this computer because the office can't be reached, or 4 for an outcome that wasn't taken because the
// message has one already. What was asked is never printed or logged.
//
//   node dist/multiplayer.js --copied-session <id>
//
// prints whose work the session looks at when it is a copy of a colleague's, and nothing when it isn't
// (copied-session.ts). It reads this computer's files alone, so it needs no runner.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { claudePaths } from "../data-layer/identity.js";
import { ownerInCopy } from "./copied-session.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type Told } from "../pipe/pipe.js";
import type { MultiplayerRequest, PipeMultiplayer } from "./request.js";

const NOT_RUNNING = "Isoplan isn't running on this computer, or this session isn't connected to it, so nothing was sent. Try again in a minute.";
const STOPPED = "Isoplan stopped before it said whether this was sent. Do it once more, the same way: it is never taken twice.";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};

/** What the script prints, and its exit code: 2 when it wasn't done, 3 when the runner holds it, 4 when the message has an outcome already. */
export async function runMultiplayer(argv: string[], stdin: string, claudeDir = claudePaths(process.env, os.homedir()).dir): Promise<{ text: string; code: 0 | 2 | 3 | 4 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  if (!session || !cwd) return { text: "usage: multiplayer.js --session <id> --cwd <folder>, with the request as JSON on stdin", code: 2 };
  let request: unknown;
  try {
    request = JSON.parse(stdin);
  } catch {
    request = null;
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) return { text: "What came on stdin wasn't a request.", code: 2 };
  const info = await readPipeInfo(claudeDir).catch(() => null);
  if (!info) return { text: NOT_RUNNING, code: 2 };
  let said: Told | null = null;
  const socket = await openPipe(info, (value) => {
    const answer = value as Partial<PipeAnswer>;
    if (answer?.type === "answer" && typeof answer.text === "string") said = { text: answer.text, ...(answer.failed && { failed: true as const }), ...(answer.held && { held: true as const }), ...(answer.settled && { settled: true as const }) };
  }).catch(() => null);
  if (!socket) return { text: NOT_RUNNING, code: 2 };
  await new Promise<void>((resolve) => {
    socket.on("close", () => resolve());
    writeLine(socket, { type: "multiplayer", v: 1, token: info.token, session, cwd, request: request as MultiplayerRequest } satisfies PipeMultiplayer);
  });
  // Set in the pipe's callback, which TypeScript doesn't follow.
  const told = said as Told | null;
  return told ? { text: told.text, code: told.settled ? 4 : told.failed ? 2 : told.held ? 3 : 0 } : { text: STOPPED, code: 2 };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// Run as dist/multiplayer.js, it asks and prints; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const copy = flag(process.argv, "--copied-session");
  if (copy) {
    process.stdout.write((await ownerInCopy(copy, claudePaths(process.env, os.homedir()).dir)) ?? "");
    process.exit(0);
  }
  const { text, code } = await runMultiplayer(process.argv.slice(2), await readStdin());
  if (text) process.stdout.write(text + "\n");
  process.exit(code);
}
