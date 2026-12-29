// What `--wait` prints for a link from a person's profile page (isoplan-app#531): how the connect it
// started ended, read from that run's lines in connect.log as status.ts reads an office's, in one
// fixed sentence each. They go into Claude's context, so nothing accounts says is passed on, the
// email included: the window named the account, and the person pressed Connect there.

import { runTag } from "./status.js";
import { CLAUDE_CODE_CONNECT_WORDS, type ConnectWords } from "./words.js";

export type ProfileResult = "connected" | "unsaved" | "cancelled" | "gone" | "busy" | "unreachable" | "no-window" | "outdated" | "failed" | "died";

/** How the connect tagged `run` ended, or null while none of its lines says. */
export function profileResultOf(log: string, run: string): ProfileResult | null {
  const tag = ` ${runTag(run)} `;
  for (const line of log.split("\n")) {
    const at = line.indexOf(tag);
    if (at < 0) continue;
    const text = line.slice(at + tag.length).trimEnd();
    if (text === "profile connected") return "connected";
    if (text.startsWith("profile connected, but")) return "unsaved";
    if (text === "profile not connected: cancelled") return "cancelled";
    if (text.startsWith("refused a profile link:")) return "busy";
    if (text.startsWith("profile not connected: ")) return failure(text);
    if (text.startsWith("couldn't connect:")) return "failed";
  }
  return null;
}

/** connect-profile.ts's reason, as one of the fixed results. */
function failure(why: string): ProfileResult {
  if (why.includes("has expired or was used")) return "gone";
  if (why.includes("couldn't be reached")) return "unreachable";
  if (why.includes("couldn't be shown")) return "no-window";
  if (why.includes("too old")) return "outdated";
  return "failed";
}

const AGAIN = "press Connect this computer on your Isoplan profile page";

/** The sentence for a link no profile page makes: `why` is parseProfileLink's. */
export const notAProfileLink = (why: string): string => `Not connected, because ${why}; ${AGAIN} to try again.`;

/** The sentence for `result`; null: no answer yet. */
export const profileResultSentence = (result: ProfileResult | null): string => profileResultIn(CLAUDE_CODE_CONNECT_WORDS, result);

/** The same, naming the coding agents on this computer. */
export function profileResultIn(words: ConnectWords, result: ProfileResult | null): string {
  const not = (why: string) => `This computer wasn't connected to an Isoplan profile, because ${why}; ${AGAIN} to try again.`;
  switch (result) {
    case null:
      return "The window on this computer asking to connect it to your Isoplan profile hasn't been answered yet: answer it, then look at your profile page.";
    case "connected":
      return `This computer is connected to your Isoplan profile. Its totals show on your profile page within a few minutes, or once you have opened a new ${words.anyAgent} window if Isoplan was only just installed.`;
    case "unsaved":
      return `Your Isoplan account accepted this computer, but that couldn't be saved here, so nothing will be sent; ${AGAIN} to try again.`;
    case "cancelled":
      return not("the window was cancelled or ran out of time");
    case "gone":
      return not("the link has expired or was already used");
    case "busy":
      return "This computer wasn't connected to an Isoplan profile, because another window asking to connect is already open on it; answer that one first.";
    case "unreachable":
      return not("Isoplan accounts couldn't be reached");
    case "no-window":
      return not("the window asking you to connect couldn't be shown on this computer");
    case "outdated":
      return `This computer wasn't connected to an Isoplan profile, because its Isoplan plugin is too old; update the plugin, open a new ${words.anyAgent} window, then ${AGAIN}.`;
    case "failed":
      return not("something went wrong");
    case "died":
      return not("the window didn't open");
  }
}
