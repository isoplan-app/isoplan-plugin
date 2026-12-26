// Sends what a session's hooks module asks about a multiplayer session (isoplan-app#530) through
// dist/multiplayer.js (src/multiplayer/main.ts), with the request as JSON on stdin: the runner checks it
// for secrets and passes it to the office. What the script prints is for whoever asked. It exits 3 when the
// office can't be reached now and the request waits on this computer until it can, and 4 when an outcome was
// refused because its message has one already.

import type { MultiplayerRequest } from "../multiplayer/request.js";
import type { Host } from "./host.js";

// The office answers in seconds; this only ends a script that hangs.
const SEND_TIMEOUT_MS = 2 * 60 * 1000;

/** `ok`: it was done, or `held`: it goes to the office once that can be reached. `settled`: a refused outcome whose message has one already. `text`: what the script printed, or that it couldn't run here. */
export interface Sent {
  ok: boolean;
  held?: true;
  settled?: true;
  text: string;
}

export async function sendRequest($: Host, request: MultiplayerRequest): Promise<Sent> {
  try {
    const cwd = await $.session.cwd();
    const script = $.plugin.root.replace(/\\/g, "/") + "/dist/multiplayer.js";
    const r = await $.process.run(["node", script, "--session", await $.session.id(), "--cwd", cwd], { cwd, stdin: JSON.stringify(request), timeoutMs: SEND_TIMEOUT_MS });
    if (r.exitCode === 0) return { ok: true, text: r.stdout.trim() };
    if (r.exitCode === 3) return { ok: true, held: true, text: r.stdout.trim() };
    if (r.stdout.trim()) return { ok: false, text: r.stdout.trim(), ...(r.exitCode === 4 && { settled: true as const }) };
    // Never the script's own words in the log: a failure may quote what was sent.
    $.ui.log(`isoplan: multiplayer ${request.do}: node exited with code ${r.exitCode}`, { to: "debug" });
  } catch {
    $.ui.log(`isoplan: multiplayer ${request.do} couldn't run`, { to: "debug" });
  }
  return { ok: false, text: "Isoplan's script couldn't run here, so nothing was sent. Try again in a minute; Node.js is needed on PATH." };
}
