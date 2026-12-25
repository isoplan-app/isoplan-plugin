// Tells Isoplan's app that a session's window is open, when it asks (IsWindowOpenLine): it has something
// to start the agent for, and Codex draws no footer of Isoplan's that would say so. Where that can't be
// told, nothing is said, and what waits goes with the person's next prompt.

import type { DataLayerLine } from "../../lines.js";
import type { PipeAgentAnswer } from "../../pipe/pipe.js";
import type { AskApp } from "../runner-link/ask-app.js";
import type { Thread } from "../thread/thread.js";

export interface SayOpenOptions {
  askApp: AskApp;
  /** When the window was seen to be open (window-open.ts); null when that can't be told. */
  openAt(thread: Thread): Promise<number | null>;
  log(text: string): void;
}

export const createSayOpen =
  ({ askApp, openAt, log }: SayOpenOptions) =>
  (thread: Thread, line: DataLayerLine): void => {
    if (line.type !== "is-window-open") return;
    const say = async () => {
      const at = await openAt(thread);
      if (at !== null) await askApp<PipeAgentAnswer>({ type: "agent-window", source: "codex", session: thread.session, at }, "agent-answer");
    };
    say().catch((err: unknown) => log(`Isoplan's app couldn't be told whether the session is open: ${String((err as Error)?.message ?? err)}`));
  };
