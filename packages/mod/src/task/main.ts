// The report tool's script (isoplan-app#360), which the hooks module runs for a session started for a task:
//
//   node dist/report.js --session <id> --cwd <folder> --key <id> --task <id> --attempt <id> [--server <address>]...   { outcome, report, files?, pr? } as JSON on stdin
//
// It prints what the agent is told and exits 2 when the report wasn't taken, so the hooks module
// reports it as an error. `--key` is the tool call's id, which keys the report. `--server` names the
// office server that said this session works on the attempt. It reports through the machine's
// runner, over the runner's pipe (src/pipe), as start-session.js starts a session: the runner speaks
// to the office as this session (machine.ts), only while this session's hooks module is connected to it.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Outcome } from "@isoplan/protocol";
import { claudePaths } from "../data-layer/identity.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeReport, type Told } from "../pipe/pipe.js";
import { checkReport } from "./report.js";
import { RUNNER_STOPPED_REPORT, unreachableReportText } from "./text.js";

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

/** What the agent is told, and the exit code: 2 when the report wasn't taken. */
export async function runReport(argv: string[], stdin: string): Promise<{ text: string; code: 0 | 2 }> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  const key = flag(argv, "--key");
  const task = flag(argv, "--task");
  const attempt = flag(argv, "--attempt");
  if (!session || !cwd || !key || !task || !attempt) {
    return { text: "usage: report.js --session <id> --cwd <folder> --key <id> --task <id> --attempt <id> [--server <address>]..., with { outcome, report, files?, pr? } on stdin", code: 2 };
  }
  let input: { outcome?: unknown; report?: unknown; files?: unknown; pr?: unknown };
  try {
    input = JSON.parse(stdin || "{}");
  } catch {
    return { text: "The call's input wasn't JSON.", code: 2 };
  }
  const problem = checkReport({ ...input, text: input.report });
  if (problem) return { text: problem, code: 2 };
  const unreachable = { text: unreachableReportText("this session can't reach Isoplan's runner on this machine"), code: 2 as const };
  let said: Told | null = null;
  try {
    const { dir: claudeDir } = claudePaths(process.env, os.homedir());
    const info = await readPipeInfo(claudeDir);
    if (!info) return unreachable;
    const request: PipeReport = {
      type: "report",
      v: 1,
      token: info.token,
      session,
      cwd,
      servers: flags(argv, "--server"),
      key,
      task,
      attempt,
      outcome: input.outcome as Outcome,
      text: input.report as string,
      ...(Array.isArray(input.files) && input.files.length ? { files: input.files as string[] } : {}),
      ...(typeof input.pr === "string" ? { pr: input.pr } : {}),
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
    return { text: unreachableReportText(String((err as Error)?.message ?? err)), code: 2 };
  }
  // Set in the pipe's callback, which TypeScript doesn't follow.
  const told = said as Told | null;
  if (told) return { text: told.text, code: told.failed ? 2 : 0 };
  return { text: RUNNER_STOPPED_REPORT, code: 2 };
}

// Run as dist/report.js, it reports and prints; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  const { text, code } = await runReport(process.argv.slice(2), await readStdin());
  process.stdout.write(text + "\n");
  process.exit(code);
}
