// Draws a session's footer from what is known of it (thread/shown.ts and Codex's own snapshot). Plain
// for now: one line, with how the session stands with each office, then Codex's model and folder, which
// Codex's own footer would show if Isoplan's weren't there.

import path from "node:path";
import { CODEX_WORDS } from "../../agent-words.js";
import { BAND_LABEL, isoplanBlue } from "../../band/isoplan-blue.js";
import { officeText, OTHER_WINDOW_TEXT, runnerDownText, updatedText } from "../../band/status-text.js";
import { notConnectedStatus } from "../../connect/not-connected.js";
import type { CodexParts } from "../parts.js";
import type { Shown } from "../thread/shown.js";
import { isLead, type Thread } from "../thread/thread.js";
import type { Element, UiTree } from "./ui-tree.js";

/** Null outside every office, where Isoplan shows nothing of itself. */
function status(shown: Shown): string | null {
  if (shown.isConnected === false) return notConnectedStatus(CODEX_WORDS);
  const offices = [...shown.offices.values()].flatMap((line) => officeText(line, shown.pairings.get(line.server)) ?? []);
  switch (shown.app) {
    case "up":
      // The app says nothing of any office until the session's first prompt.
      if (!shown.offices.size) return "ready";
      return [...offices, ...(shown.hasNewerPlugin ? [updatedText(CODEX_WORDS)] : [])].join(" · ") || null;
    case "connecting":
      return "starting…";
    case "elsewhere":
      return OTHER_WINDOW_TEXT;
    case "too-old":
      return `Isoplan on this computer needs updating before it takes this session: ${CODEX_WORDS.reload}`;
    default:
      return runnerDownText(CODEX_WORDS, shown.app === "down" ? undefined : shown.app);
  }
}

export const drawFooter = (_parts: CodexParts) => (thread: Thread): UiTree => {
  const { shown, snapshot, folder } = thread;
  const items: Element[] = [];
  // A subagent's own thread, on the screen for a look at it, is reported with its lead's session.
  const said = isLead(thread) ? status(shown) : null;
  if (said !== null) items.push({ type: "text", props: { color: isoplanBlue(null), weight: "bold" }, children: [BAND_LABEL] }, { type: "text", children: [said] });
  if (snapshot?.model) items.push({ type: "text", props: { color: "status-model" }, children: [[snapshot.model.name, snapshot.model.reasoning].filter(Boolean).join(" ")] });
  const where = snapshot?.folder ?? folder;
  if (where) items.push({ type: "text", props: { color: "status-path" }, children: [path.basename(where) || where] });
  return { type: "row", props: { gap: 2, rowGap: 0, wrap: "wrap" }, children: items };
};
