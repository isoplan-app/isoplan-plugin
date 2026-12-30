// Sends what a session's hooks module asks about a conflict with another agent (isoplan-app#490) through
// dist/conflict.js (src/conflicts/main.ts), with the request as JSON on stdin. What the script prints is for
// the agent; it exits 2 when nothing was sent.

import type { ConflictRequest } from "../conflicts/request.js";
import type { Host } from "./host.js";

// The runner answers in seconds, or says that it couldn't; this only ends a script that hangs.
const SEND_TIMEOUT_MS = 2 * 60 * 1000;

export async function sendConflictRequest($: Host, request: ConflictRequest): Promise<{ ok: boolean; text: string }> {
  try {
    const cwd = await $.session.cwd();
    const script = $.plugin.root.replace(/\\/g, "/") + "/dist/conflict.js";
    const r = await $.process.run(["node", script, "--session", await $.session.id(), "--cwd", cwd], { cwd, stdin: JSON.stringify(request), timeoutMs: SEND_TIMEOUT_MS });
    const text = r.stdout.trim();
    if (r.exitCode === 0 || text) return { ok: r.exitCode === 0, text };
    // Never the script's own words in the log: a failure may quote what was sent.
    $.ui.log(`isoplan: conflict ${request.do}: node exited with code ${r.exitCode}`, { to: "debug" });
  } catch {
    $.ui.log(`isoplan: conflict ${request.do} couldn't run`, { to: "debug" });
  }
  return { ok: false, text: "Isoplan's script couldn't run here, so nothing was sent. Try again in a minute; Node.js is needed on PATH." };
}
