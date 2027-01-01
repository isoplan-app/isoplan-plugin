// Runs one command of the check with its output in a file, and says in Terminal how far it is.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const MINUTE = 60_000;
/** A colour or another control sequence of a terminal. */
const CONTROL = /\x1b\[[0-?]*[ -/]*[@-~]/g;
export const plain = (text) => text.replace(CONTROL, "");

/** The last lines of a step's output. */
export const lastLines = (log, n = 40) => plain(fs.readFileSync(log, "utf8")).trimEnd().split("\n").slice(-n).join("\n");

/** How many test files have ended, by what vitest wrote so far. */
const filesDone = (log) => plain(fs.readFileSync(log, "utf8")).match(/^ [✓❯×↓] \S+\.test\.ts /gmu)?.length ?? 0;

/**
 * Resolves to how it ended and how long it took. A command that isn't done after `minutes` is stopped
 * with all it started. `files` is how many test files it runs, for the progress.
 *
 * @param {{ log: string, cwd: string, minutes: number, files?: number, env?: Record<string, string> }} o
 * @returns {Promise<{ ok: boolean, log: string, seconds: number, tookTooLong: boolean }>}
 */
export function runStep(command, args, { log, cwd, minutes, files, env = {} }) {
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, "w");
  const began = Date.now();
  // A process group of its own, so that all of it can be stopped.
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", out, out], detached: true, windowsHide: true });
  let tookTooLong = false;
  const limit = setTimeout(() => {
    tookTooLong = true;
    process.kill(-child.pid, "SIGKILL");
  }, minutes * MINUTE);
  let said = 0;
  const progress = setInterval(() => {
    const done = files ? filesDone(log) : 0;
    if (done > said && done < files) console.log(`        ${done} of ${files} parts done`);
    said = done;
  }, MINUTE);
  return new Promise((resolve) => {
    const end = (ok) => {
      clearTimeout(limit);
      clearInterval(progress);
      fs.closeSync(out);
      resolve({ ok, log, seconds: Math.round((Date.now() - began) / 1000), tookTooLong });
    };
    child.on("error", (err) => (fs.writeSync(out, String(err)), end(false)));
    child.on("exit", (code) => end(code === 0));
  });
}
