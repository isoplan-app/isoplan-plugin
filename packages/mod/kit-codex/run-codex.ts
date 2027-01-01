// Runs a command of Codex's that ends by itself, on the made-up computer.

import { spawnSync } from "node:child_process";
import { getCodex } from "./get-codex.js";
import type { Computer } from "./made-up-computer.js";

export function runCodex({ env, repo }: Computer, ...args: string[]): string {
  const { status, stdout, stderr } = spawnSync(getCodex().codex, args, { cwd: repo, env, windowsHide: true, encoding: "utf8", input: "", timeout: 60_000 });
  if (status !== 0) throw new Error(`codex ${args.join(" ")} failed: ${stderr || stdout}`);
  return stdout.trim();
}
