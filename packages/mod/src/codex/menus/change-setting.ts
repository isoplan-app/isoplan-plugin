// Sends a settings change its person picked to Isoplan's app, which alone makes it, and only with the key
// it gave this session's Isoplan (pipe/server.ts). The key goes nowhere else, and is never logged.

import type { PipeAnswer } from "../../pipe/pipe.js";
import type { ChangeDone, SettingsChange } from "../../settings/office.js";
import { RUNNER_UNREACHABLE_TEXT } from "../../settings/unreachable-text.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { NO_ANSWER_TEXT, NOT_READY_TEXT, OTHER_WINDOW_TEXT } from "./text.js";

/** Done once the office has it. The person closing the menu meanwhile doesn't call it off: it may have been made by then. */
export async function changeSetting({ askApp, config }: Pick<CodexParts, "askApp" | "config">, thread: Thread, server: string, change: SettingsChange): Promise<ChangeDone> {
  const { settingsKey: key, session, shown } = thread;
  if (!key) return { text: shown.app === "elsewhere" ? OTHER_WINDOW_TEXT : shown.app === "connecting" ? NOT_READY_TEXT : RUNNER_UNREACHABLE_TEXT, failed: true };
  const { codexMenuWaitSeconds } = await config();
  const said = await askApp<PipeAnswer>({ type: "settings-change", session, key, server, change }, "answer", AbortSignal.timeout(codexMenuWaitSeconds * 1000));
  if (said === "called-off") return { text: NO_ANSWER_TEXT, failed: true };
  // It takes these from every session it knows, so one that answers nothing stopped just then.
  if (typeof said === "string") return { text: RUNNER_UNREACHABLE_TEXT, failed: true };
  const { text, failed, link } = said.answer;
  return { text, ...(failed && { failed }), ...(typeof link === "string" && { link }) };
}
