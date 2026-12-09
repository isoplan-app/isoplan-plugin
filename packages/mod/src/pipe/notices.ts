// The pipe's end asks the runner for its session's notices as the session starts (isoplan-app#469),
// apart from its hello: the runner answers from what the offices already sent, whether or not the
// session has a transcript yet, which Claude Code writes only at the first prompt, and the runner
// reports a session only from then on. With the runner out of reach it waits for the machine's start
// (startMachine, which starts the runner with no window), then tries again every `retryMs` until
// `waitMs` has passed since it began. After that the hooks module has the notices once its end's hello
// goes through, as the runner sends them with it.

import type { NoticesLine } from "../lines.js";
import { openPipe, readPipeInfo, writeLine, type PipeInfo, type PipeNotices } from "./pipe.js";

export interface AskNoticesOptions {
  claudeDir: string;
  session: string;
  cwd: string;
  out(line: NoticesLine): void;
  /** Settles once the machine's start has started the runner, or found it running. */
  started: Promise<unknown>;
  waitMs: number;
  retryMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  readInfo?: (claudeDir: string) => Promise<PipeInfo | null>;
}

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks once the runner can be reached: `answered`, `unanswered` by a runner from before notices, or `timed-out`. */
export async function askNotices(o: AskNoticesOptions): Promise<"answered" | "unanswered" | "timed-out"> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? sleepFor;
  const readInfo = o.readInfo ?? readPipeInfo;
  const began = now();
  for (let tries = 0; ; tries++) {
    const info = await readInfo(o.claudeDir);
    let answer: NoticesLine | null = null;
    const socket =
      info &&
      (await openPipe(info, (value) => {
        const line = value as Partial<NoticesLine> | null;
        if (line?.type === "notices" && Array.isArray(line.notices)) answer = line as NoticesLine;
      }));
    if (socket && info) {
      await new Promise<void>((resolve) => {
        socket.on("close", () => resolve());
        writeLine(socket, { type: "notices", v: 1, token: info.token, session: o.session, cwd: o.cwd } satisfies PipeNotices);
      });
      if (!answer) return "unanswered";
      o.out(answer);
      return "answered";
    }
    if (tries === 0) await o.started;
    const left = o.waitMs - (now() - began);
    if (left <= 0) return "timed-out";
    await sleep(Math.min(o.retryMs, left));
  }
}
