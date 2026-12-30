// `waiting_handover`: Isoplan's app calls it in a session that nobody has typed in yet, whose person has a
// footer of their own, for the invitations and handovers that wait to be menus there (popup/waiting-popup.ts
// says why). The model never can: it is one of Codex's own tools (mcp/tools.ts). It offers those and nothing
// else, so a program that calls it changes no setting; only the person can answer the menu.

import type { Tool } from "../mcp/tools.js";
import { joinWithNextPrompt } from "../join/waiting-invitation.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { allNoticesCame } from "./notices-came.js";
import { offerWaiting } from "./offer-waiting.js";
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
      await allNoticesCame(thread, (await parts.config()).noticesWaitSeconds * 1000, signal);
      // Its footer has been read meanwhile, or somebody typed.
      if (thread.readAt !== null) return say();
      const { kept } = await offerWaiting(
        parts,
        { text: "", thread, folder: thread.folder, signal, forms, typedBy: async () => "person" },
        { take: ({ code }) => void (answer.take = code), join: (invitation) => (joinWithNextPrompt(thread, invitation), void (answer.join = true)) },
      );
      // Nothing here is a line of its own on their screen.
      thread.toSay.push(...kept);
      return say();
    },
  };
}
