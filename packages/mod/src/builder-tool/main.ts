// The employee builder's tools' script (isoplan-app#456), which the hooks module runs for an agent in
// any session connected to an office that takes them (hooks/builder-tools-register.ts):
//
//   node dist/builder-tool.js --session <id> --cwd <folder> --tool <name>   what the agent gave, as JSON on stdin
//
// It prints what the agent is told and exits 2 when nothing was done, so the hooks module reports it
// as an error. It calls through the machine's runner, over the runner's pipe (src/pipe), as
// ask-expert.js asks: the runner sends the ask to the office as this session
// (runner/builder-tools.ts), only while this session's hooks module is connected to it.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { claudePaths } from "../data-layer/identity.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeBuilderTool, type Told } from "../pipe/pipe.js";
import { BUILDER_TOOL_NO_ANSWER, builderToolUnreachableText } from "./text.js";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** What the agent is told, and the exit code: 2 when nothing was done. */
export async function runBuilderTool(argv: string[], stdin: string): Promise<{ text: string; code: 0 | 2 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  const tool = flag(argv, "--tool");
  if (!session || !cwd || !tool) return { text: "usage: builder-tool.js --session <id> --cwd <folder> --tool <name>, with what the agent gave as JSON on stdin", code: 2 };
  let input: unknown;
  try {
    input = JSON.parse(stdin || "{}");
  } catch {
    return { text: "The call's input wasn't JSON.", code: 2 };
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return { text: "The call's input wasn't an object.", code: 2 };
  const unreachable = { text: builderToolUnreachableText("this session can't reach the Isoplan app on this machine"), code: 2 as const };
  let said: Told | null = null;
  try {
    const { dir: claudeDir } = claudePaths(process.env, os.homedir());
    const info = await readPipeInfo(claudeDir);
    if (!info) return unreachable;
    const request: PipeBuilderTool = { type: "builder-tool", v: 1, token: info.token, session, cwd, tool, input: input as Record<string, unknown> };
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
    return { text: builderToolUnreachableText(String((err as Error)?.message ?? err)), code: 2 };
  }
  // Set in the pipe's callback, which TypeScript doesn't follow.
  const told = said as Told | null;
  if (told) return { text: told.text, code: told.failed ? 2 : 0 };
  return { text: BUILDER_TOOL_NO_ANSWER, code: 2 };
}

// Run as dist/builder-tool.js, it calls and prints; imported (its tests), it does nothing. Node loads
// the script by its real path, so a plugin folder reached through a link still matches.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const { text, code } = await runBuilderTool(process.argv.slice(2), await readStdin());
  process.stdout.write(text + "\n");
  process.exit(code);
}
