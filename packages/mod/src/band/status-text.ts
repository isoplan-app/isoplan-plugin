// The words that say how a session stands with each office and with Isoplan's runner on this computer:
// Claude Code's status line shows them, after its own `isoplan:`, so none of them names Isoplan first,
// and Codex's footer. What an agent calls its commands and how it updates comes from its words (agent-words.ts).

import type { AgentWords } from "../agent-words.js";
import type { PairLine, StatusLine } from "../lines.js";

/** A newer version of the plugin is on this computer than the session runs. */
export const updatedText = (words: AgentWords) => `${words.reload} to update`;

/** The runner can't be reached: it is being started, or, by why, it won't be. */
export const runnerDownText = (words: AgentWords, held: "held-off" | "not-installed" | undefined) =>
  held === "held-off"
    ? `this session isn't reaching the office: ${words.runner} is holding off for up to an hour (${words.runnerLog} says why)`
    : held === "not-installed"
      ? `this session isn't reaching the office: ${words.runner} isn't installed; ${words.installRunner}`
      : `this session isn't reaching the office until ${words.runner} is back; starting it`;

/** An earlier version of the plugin still reports the session. */
export const earlierCopyText = (words: AgentWords) => `an earlier copy of Isoplan reports this session until this window reloads: ${words.reload}`;
export const OTHER_WINDOW_TEXT = "this session is reported from its other window";

/** Once on this computer, beside the first office a session connects to (isoplan-app#526). */
export const introduceText = (words: AgentWords) => `hand work over with ${words.handoverCommand}, and change repos and people with ${words.settingsCommand}`;

/** One office's part, by its label; undefined for one that shows nothing. `pair`: its link waiting to be clicked. */
export function officeText(line: StatusLine, pair: PairLine | undefined): string | undefined {
  const label = line.label ?? line.server;
  switch (line.state) {
    case "waiting":
      return `${label} ready`; // paired, with nothing to report until the first prompt
    case "connecting":
      return `${label} connecting…`;
    case "connected":
      return `${label} ✓`;
    // Outside the office Isoplan shows nothing: nothing of the session is sent, and the developer's
    // own work isn't interrupted. The data layer's log still says why.
    case "not-wanted":
    case "not-approved":
    case "no-list":
      return undefined;
    case "taken":
      return `${label}: this session belongs to someone else on the office, so it isn't reported`;
    case "not-shared":
      return `${label}: session sharing is off, so this session isn't sent`;
    // Only another coding agent's session hears this (source-session-gate.ts).
    case "source-not-taken":
      return `${label} needs updating before it takes this session`;
    case "insecure":
      return `${label}: not reporting: ${line.server} is plain ws:// to another machine${line.unchecked ? " (whether its office takes this repo can't be checked)" : ""}; use wss://, or set "allowPlainWs": true in config.json`;
    case "pairing":
      return pair ? pairText(pair) : `${label} waiting for this machine to be paired`;
    case "disconnected":
      // The session's own link says when it tries again; without one, the runner's link does the trying.
      return `${label} can't be reached; ${line.retryInMs === undefined ? "trying again" : `retrying in ${Math.max(1, Math.round(line.retryInMs / 1000))}s`}`;
  }
}

/** An office that wants this computer paired, with the link that does it. */
export const pairText = (line: PairLine) => `${line.label ?? line.server}: Pair this machine: ${line.url}`;
