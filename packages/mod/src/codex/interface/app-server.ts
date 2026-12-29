// A Codex of Isoplan's own to ask: `codex app-server`, hidden, with no window and no session in it. It
// reads what every Codex window on this computer writes, those of the background server and those with a
// server of their own, so it serves for both. It starts in about a twentieth of a second. It is to do
// nothing else: without the person's plugins, which it would look for updates of, and out of reach of
// Codex's remote control. It ends when it is closed, and when the process that started it ends.
//
// Codex calls this interface experimental, so whoever asks here does without when it fails.

import { spawn } from "node:child_process";
import type { CodexRecord } from "../../runner/codex-record.js";
import { onLines } from "../lines-of.js";
import { createCalls, type Calls } from "./calls.js";

export interface AppServer extends Pick<Calls, "call" | "isOpen"> {
  /** Resolves once it has ended: until then it is in Codex's folder, which Windows won't let anyone move meanwhile. */
  close(): Promise<void>;
}

/** Started at once: what is asked of it meanwhile waits for it. */
export function openAppServer({ command, home }: CodexRecord, timeoutMs: number): AppServer {
  const [program, ...before] = command;
  const child = spawn(program!, [...before, "-c", "features.plugins=false", "app-server"], { cwd: home, env: { ...process.env, CODEX_HOME: home, CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1" }, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const calls = createCalls((text) => void child.stdin.write(`${text}\n`), timeoutMs);
  const gone = new Promise<void>((resolve) => void child.on("error", () => resolve()).on("exit", () => resolve()));
  child.on("error", calls.ended).on("close", calls.ended);
  // It may be gone before all is written, which its end tells.
  child.stdin.on("error", () => {});
  onLines(child.stdout, calls.heard);
  // One that won't begin says no to whatever is asked next, too.
  calls.begin().catch(() => {});
  return { call: calls.call, isOpen: calls.isOpen, close: () => (child.kill(), gone) };
}
