// The start_session tool's script (isoplan-app#253), which the hooks module runs for the lead:
//
//   node dist/start-session.js --session <id> --cwd <folder> --key <id> [--server <address>]...   { task?, task_id?, deps? } as JSON on stdin
//
// It prints what the agent is told and exits 2 when no session was started or will be, so the hooks
// module reports it as an error. `--key` is the tool call's id, so a call sent again is the same
// start. `--server` names an office server that lets the session start sessions. It starts through
// the machine's runner, over the runner's pipe (src/pipe), as ask-expert.js asks: the runner speaks
// to the office as this session (machine.ts), only while this session's hooks module is connected to it.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { claudePaths } from "../data-layer/identity.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeStartSession, type Told } from "../pipe/pipe.js";
import { unreachableText } from "./text.js";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};
const flags = (argv: string[], name: string) => argv.flatMap((arg, i) => (arg === name && argv[i + 1] !== undefined ? [argv[i + 1]!] : []));

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** What the agent is told, and the exit code: 2 when no session was started. */
export async function runStartSession(argv: string[], stdin: string): Promise<{ text: string; code: 0 | 2 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  const key = flag(argv, "--key");
  if (!session || !cwd || !key) return { text: "usage: start-session.js --session <id> --cwd <folder> --key <id> [--server <address>]..., with { task?, task_id?, deps? } on stdin", code: 2 };
  let input: { task?: unknown; task_id?: unknown; deps?: unknown };
  try {
    input = JSON.parse(stdin || "{}");
  } catch {
    return { text: "The call's input wasn't JSON.", code: 2 };
  }
  const deps = Array.isArray(input.deps) ? input.deps.filter((d): d is string => typeof d === "string") : [];
  const unreachable = { text: unreachableText("this session can't reach Isoplan's runner on this machine"), code: 2 as const };
  let said: Told | null = null;
  try {
    const { dir: claudeDir } = claudePaths(process.env, os.homedir());
    const info = await readPipeInfo(claudeDir);
    if (!info) return unreachable;
    const request: PipeStartSession = {
      type: "start-session",
      v: 1,
      token: info.token,
      session,
      cwd,
      servers: flags(argv, "--server"),
      key,
      ...(typeof input.task === "string" ? { spec: input.task } : {}),
      ...(typeof input.task_id === "string" && input.task_id ? { task: input.task_id } : {}),
      deps,
    };
    const socket = await openPipe(info, (value) => {
      const answer = value as Partial<PipeAnswer>;
      if (answer?.type === "answer" && typeof answer.text === "string") said = answer.failed === true ? { text: answer.text, failed: true } : { text: answer.text };
    });
    if (!socket) return unreachable;
    await new Promise<void>((resolve) => {
      socket.on("close", () => resolve());
      writeLine(socket, request);
    });
  } catch (err) {
    return { text: unreachableText(String((err as Error)?.message ?? err)), code: 2 };
  }
  // Set in the pipe's callback, which TypeScript doesn't follow.
  const told = said as Told | null;
  if (told) return { text: told.text, code: told.failed ? 2 : 0 };
  // A runner that stopped mid-start may have started it: the same call again, under its key, says.
  return { text: "Isoplan's runner stopped before it said whether the session started. Call start_session again with the same input to find out; it won't start a second one.", code: 2 };
}

// Run as dist/start-session.js, it starts and prints; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const { text, code } = await runStartSession(process.argv.slice(2), await readStdin());
  process.stdout.write(text + "\n");
  process.exit(code);
}
