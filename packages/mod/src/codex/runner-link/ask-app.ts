// One message to Isoplan's app on this computer and its one answer, on a connection of their own, as
// everything but a session's own link goes (pipe/pipe.ts).

import { openPipe, writeLine, type PipeInfo } from "../../pipe/pipe.js";
import type { AppSilence } from "./app-silence.js";

/** A message of any kind, without the version, the token and the agent that go with every one. */
export type ToApp = { type: string; [field: string]: unknown };

/**
 * What became of it. `unreachable`: nothing was sent, as the app isn't running or is from before Codex
 * sessions. `refused`: it closed the connection with no answer, which is what an app from before that
 * kind of message does, or one that stopped just then. `called-off`: `signal` was aborted; the app may
 * have done it all the same.
 */
export type FromApp<Answer> = { answer: Answer } | "unreachable" | "refused" | "called-off";

/** It waits for as long as the app takes to answer: whoever can't gives a `signal`. `answersWith` is the answer's own `type`. */
export interface AskApp {
  <Answer>(message: ToApp, answersWith: string, signal?: AbortSignal): Promise<FromApp<Answer>>;
}

/** The app answers these from what it knows, at once; the others may be work, or a question to someone. */
const isAnsweredAtOnce = ({ type }: ToApp) => type.startsWith("agent-");

/** `find` says where the app is; null when it isn't there, or mustn't be sent anything (takes-codex.ts). */
export const createAskApp =
  (find: () => Promise<PipeInfo | null>, silence?: AppSilence): AskApp =>
  async <Answer>(message: ToApp, answersWith: string, signal?: AbortSignal) => {
    const info = await find();
    if (signal?.aborted) return "called-off";
    const heard = isAnsweredAtOnce(message) ? silence?.asked() : undefined;
    let answer: Answer | null = null;
    let answered = () => {};
    const socket =
      info &&
      (await openPipe(info, (line) => {
        if ((line as { type?: unknown } | null)?.type !== answersWith) return;
        answer = line as Answer;
        answered();
      }));
    if (!socket) {
      heard?.("gone");
      return "unreachable";
    }
    const callOff = () => socket.destroy();
    if (signal?.aborted) callOff();
    signal?.addEventListener("abort", callOff, { once: true });
    // The answer is all that is waited for: Windows takes some 60 ms more to close a pipe that the app has ended.
    await new Promise<void>((resolve) => {
      answered = resolve;
      if (socket.closed) return resolve();
      socket.on("close", () => resolve());
      if (!socket.destroyed) writeLine(socket, { source: "codex", ...message, v: 1, token: info.token });
    });
    signal?.removeEventListener("abort", callOff);
    socket.destroy();
    heard?.(answer ? "answered" : signal?.aborted ? "called-off" : "gone");
    return answer ? { answer } : signal?.aborted ? "called-off" : "refused";
  };
