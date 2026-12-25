// `waiting_handover`: Isoplan's app calls it in a session that nobody has typed in yet, whose person has a
// footer of their own, for the handovers that wait to be a menu there (popup/waiting-popup.ts says why).
// The model never can: it is one of Codex's own tools (mcp/tools.ts). It offers handovers and nothing
// else, so a program that calls it changes no setting; only the person can answer the menu.

import type { Tool } from "../mcp/tools.js";
import { takeableHandovers } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { nowAsked } from "./already-asked.js";
import { workAsForms } from "./as-forms.js";
import { handoverMenu } from "./handover-menu.js";
import { noticesCame } from "./notices-came.js";
import { WAITING_TOOL, type WaitingAnswer } from "./waiting-answer.js";

/** `connect`: links the session to Isoplan's app, which has heard nothing of it yet. */
export function waitingHandoverTool(parts: CodexParts, connect: (thread: Thread) => void): Tool {
  return {
    name: WAITING_TOOL,
    title: "Isoplan",
    description: "Called by Isoplan's own app, never by you.",
    inputSchema: { type: "object", properties: { folder: { type: "string" } }, additionalProperties: false },
    isCodexsOwn: true,
    isReadOnly: true,
    async run({ folder }, { thread: id, signal, forms }) {
      const answer: WaitingAnswer = {};
      const say = () => ({ text: JSON.stringify(answer) });
      if (!id || typeof folder !== "string" || !folder) return say();
      const thread = parts.threads.of(id);
      thread.folder ??= folder;
      connect(thread);
      await noticesCame(thread, (await parts.config()).noticesWaitSeconds * 1000, signal);
      // Its footer has been read meanwhile, or somebody typed.
      const handovers = takeableHandovers(thread);
      if (thread.readAt !== null || !handovers.length) return say();
      const menu = handoverMenu(parts, thread, { take: ({ code }) => void (answer.take = code) });
      const done = await workAsForms(menu, { text: "", thread, folder: thread.folder, signal, forms, typedBy: async () => "person" });
      // Called off, or not shown: their first prompt asks.
      if (done !== "unseen" && !signal.aborted) nowAsked(thread, handovers);
      // Nothing here is a line of its own on their screen.
      thread.toSay.push(...menu.kept());
      return say();
    },
  };
}
