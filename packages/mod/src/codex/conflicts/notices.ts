// How a conflict with another agent stands (isoplan-app#490), for a Codex session's person: in the footer at
// once, and in the conversation, where it stays, with the next hook that shows a line
// (hook-tool/agent-event-tool.ts).
//
// Isoplan's app says each line to every new connection of the session's until it hears that the line is in the
// conversation (runner/conflicts-in-codex.ts), since this process may end before it is. Here each is told
// once, and one the person hasn't read gives way to the next about the same conflict.

import type { ConflictNoticeLine } from "../../conflicts/lines.js";
import type { ConflictRequest } from "../../conflicts/request.js";
import { wordsForPeople } from "../../conflicts/words-for-people.js";
import type { AskApp } from "../runner-link/ask-app.js";
import type { Thread } from "../thread/thread.js";

export interface ConflictNotices {
  /** The app said how a conflict stands. */
  came(thread: Thread, line: ConflictNoticeLine): void;
  /** Lines of `Thread.toSay` went into the conversation. */
  said(thread: Thread, lines: readonly string[]): void;
}

interface Notice {
  line: ConflictNoticeLine;
  text: string;
  isSaid: boolean;
}

export function createConflictNotices(askApp: AskApp): ConflictNotices {
  /** The last of each conflict, by its id. */
  const last = new WeakMap<Thread, Map<string, Notice>>();
  const of = (thread: Thread) => last.get(thread) ?? last.set(thread, new Map()).get(thread)!;

  function shown({ session, folder }: Thread, { server, id, revision }: ConflictNoticeLine): void {
    const request: ConflictRequest = { do: "shown", server, id, revision };
    void askApp({ type: "conflict", session, cwd: folder ?? "", request }, "answer");
  }

  return {
    came(thread, line) {
      const before = of(thread).get(line.id);
      if (before?.line.revision === line.revision) {
        if (before.isSaid) shown(thread, line);
        return;
      }
      if (before && !before.isSaid) thread.toSay.splice(0, thread.toSay.length, ...thread.toSay.filter((text) => text !== before.text));
      thread.shown.conflictsLeft.delete(line.id);
      const { text: words, summary } = wordsForPeople(line);
      // Nothing is left to do: the footer has the rest, with its colour.
      const isDone = line.how === "resolved" && line.severity !== "high";
      const text = isDone || !summary ? words : `${words} ${summary}`;
      of(thread).set(line.id, { line, text, isSaid: false });
      if (isDone) thread.shown.conflict = line;
      else thread.shown.conflictsLeft.set(line.id, { text, shorter: words });
      if (!thread.toSay.includes(text)) thread.toSay.push(text);
    },
    said(thread, lines) {
      for (const notice of of(thread).values()) {
        if (notice.isSaid || !lines.includes(notice.text)) continue;
        notice.isSaid = true;
        // It stays in the conversation, so the footer lets go of it.
        thread.shown.conflictsLeft.delete(notice.line.id);
        shown(thread, notice.line);
      }
    },
  };
}
