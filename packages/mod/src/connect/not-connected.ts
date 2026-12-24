// What a computer with no Isoplan office says, so someone who has just installed the plugin knows the
// next step (isoplan-app#466): one status line in every session until an office is set up, and the
// same in a sentence from /isoplan:connect and /isoplan:repos. The address is the site's own Get
// started, which makes a new office; someone whose team already has one connects from its page, so
// the status line names both, and an invited member isn't sent to make an office of their own (isoplan-app#526).

import { CLAUDE_CODE_CONNECT_WORDS, type ConnectWords } from "./words.js";

/** Where a new office is made: isoplan.app's Get started. */
export const START_URL = "https://accounts.isoplan.app/start?plan=free";

// The button to press: of the agents that have the plugin on here (words.ts), or of the one the person is in (agent-words.ts).
type Button = Pick<ConnectWords, "connectButton">;

/** The status line of a session on such a computer, after what names Isoplan in it. */
export const notConnectedStatus = (words: Button) => `not connected · start an office at ${START_URL}, or open your team's office and press ${words.connectButton}`;

/** The same as a sentence. */
export const notConnectedSentence = (words: Button) => `This computer isn't connected to an Isoplan office yet. Start one at ${START_URL}, or open your team's office in the browser and press ${words.connectButton}.`;

/** The session's status line, after the `isoplan:` Claude Code puts before every line of the plugin's. */
export const NOT_CONNECTED_STATUS = notConnectedStatus(CLAUDE_CODE_CONNECT_WORDS);

/** /isoplan:connect's and /isoplan:repos's answer. */
export const NOT_CONNECTED_SENTENCE = notConnectedSentence(CLAUDE_CODE_CONNECT_WORDS);

/** The docs' guide to connecting from an office, which the settings band opens on a pick. */
export const CONNECT_GUIDE_URL = "https://docs.isoplan.app/guides/connect-claude-code";
