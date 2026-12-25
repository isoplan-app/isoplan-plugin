// What Codex shows of a session, told to Isoplan's app as an `agent-footer`: at once when it says
// something new, and otherwise every few seconds, which is how the app knows that the session is still
// open on a screen. It counts one as shown now for `footerFreshSeconds`, so it must hear more often.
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
  now?: () => number;
}

/** Answers what takes in a thread's newest footer read. It settles once the app has been told, and never fails; the footer doesn't wait for it. */
export function createFooterReads({ askApp, everyMs, now = Date.now }: FooterReadsOptions): (thread: Thread) => Promise<void> {
  const told = new Map<string, { said: string; at: number }>();
  const telling = new Set<string>();
  return async (thread) => {
    const { snapshot, readAt } = thread;
    if (!snapshot || readAt === null || !isLead(thread) || thread.shown.app !== "up" || telling.has(thread.id)) return;
    const read = {
      name: snapshot.name !== null && isForIsoplan(snapshot.name) ? null : snapshot.name,
      contextWindow: snapshot.contextWindow,
      used: snapshot.isUsed,
      ...(snapshot.state && { ready: snapshot.state === "ready" }),
      ...(thread.promptAt !== null && { promptAt: thread.promptAt }),
    };
    const said = JSON.stringify(read);
    const last = told.get(thread.id);
    if (last?.said === said && now() - last.at < everyMs) return;
    telling.add(thread.id);
    const at = now();
    const answer = await askApp<PipeAgentAnswer>({ type: "agent-footer", source: "codex", session: thread.session, ...read, at: readAt }, "agent-answer").catch(() => null);
    if (answer && typeof answer !== "string" && !answer.answer.unregistered) told.set(thread.id, { said, at });
    telling.delete(thread.id);
  };
}
