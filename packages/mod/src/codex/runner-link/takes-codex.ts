// Whether Isoplan's app on this computer is new enough to have Codex sessions. One from before takes
// their hello for a Claude Code session's and closes the connection on everything else they send, so
// nothing is said to it but this: a question it doesn't know, which it answers with nothing at all. No
// version says it as surely, since the app may be the plugin's copy or the desktop app.

import { readPipeInfo, type PipeAgentAnswer, type PipeInfo } from "../../pipe/pipe.js";
import type { AppSilence } from "./app-silence.js";
import { createAskApp } from "./ask-app.js";

/** Where the app is, once it is known to have Codex sessions; `too-old` when it doesn't, null while it can't be reached. */
export type FindApp = () => Promise<PipeInfo | "too-old" | null>;

/** No session's: only that it is answered at all matters. */
const NO_SESSION = "isoplan-asks-if-codex-is-known";
/** An app that is there and doesn't answer for this long can't be reached now. */
const ANSWERS_MS = 8000;

export function createFindApp(claudeDir: string, silence?: AppSilence): FindApp {
  // An app that starts again is a new one, with a token of its own.
  let known: string | null = null;
  return async () => {
    const info = await readPipeInfo(claudeDir);
    if (!info || info.token === known) return info;
    const said = await createAskApp(async () => info, silence)<PipeAgentAnswer>({ type: "agent-session", source: "codex", session: NO_SESSION }, "agent-answer", AbortSignal.timeout(ANSWERS_MS));
    if (said === "unreachable" || said === "called-off") return null;
    // One that stopped before it could answer looks the same as one that is too old, so that is asked again.
    if (said === "refused") return "too-old";
    known = info.token;
    return info;
  };
}
