// What Codex shows of a session, told to Isoplan's app as an `agent-footer`: at once when it says
// something new, and otherwise with each read, about once a second, which is how the app knows that the
// session is still open on a screen, and soon when it isn't any more (runner/closed-windows.ts).
//
// Its person may look at a subagent of it instead, for as long as they like, and Codex then reads the
// subagent's footer alone. The session is on the screen all the same, and that is all that is said of it.
//
// With each goes who started this process, which is what keeps the session: Codex's window, or the
// background server that windows share.
//
// Codex names a session with the person's first words. Where those were for Isoplan ("1", to take a
// handover), the name says nothing about the work, so it isn't passed on.

import type { PipeAgentAnswer } from "../../pipe/pipe.js";
import { isForIsoplan } from "../prompt/for-isoplan.js";
import { isLead, type Thread } from "../thread/thread.js";
import type { AskApp } from "./ask-app.js";

export interface FooterReadsOptions {
  askApp: AskApp;
  everyMs: number;
  /** The process that started this one. */
  parent?: number;
  now?: () => number;
}

/** Answers what takes in a thread's newest footer read. It settles once the app has been told, and never fails; the footer doesn't wait for it. */
export function createFooterReads({ askApp, everyMs, parent = process.ppid, now = Date.now }: FooterReadsOptions): (thread: Thread) => Promise<void> {
  const told = new Map<string, { said: string; at: number }>();
  const telling = new Set<string>();
  return async (thread) => {
    const { snapshot, readAt } = thread;
    // Only a session's lead has a link to the app, which says whether that is up (link.ts).
    if (!snapshot || readAt === null || (isLead(thread) && thread.shown.app !== "up") || telling.has(thread.id)) return;
    const read = isLead(thread)
      ? {
          name: snapshot.name !== null && isForIsoplan(snapshot.name) ? null : snapshot.name,
          contextWindow: snapshot.contextWindow,
          used: snapshot.isUsed,
          ...(snapshot.state && { ready: snapshot.state === "ready" }),
          ...(thread.promptAt !== null && { promptAt: thread.promptAt }),
        }
      : { name: null, contextWindow: null, used: true };
    const said = JSON.stringify(read);
    const last = told.get(thread.id);
    if (last?.said === said && now() - last.at < everyMs) return;
    telling.add(thread.id);
    const at = now();
    const answer = await askApp<PipeAgentAnswer>({ type: "agent-footer", source: "codex", session: thread.session, ...read, parent, at: readAt }, "agent-answer").catch(() => null);
    if (answer && typeof answer !== "string" && !answer.answer.unregistered) told.set(thread.id, { said, at });
    telling.delete(thread.id);
  };
}
