// What a computer with no Isoplan office says, so someone who has just installed the plugin knows the
// next step (isoplan-app#466): one status line in every session until an office is set up, and the
// same in a sentence from /isoplan:connect and /isoplan:repos. The address is the site's own Get
// started, which makes a new office; someone whose team already has one connects from its page.

/** Where a new office is made: isoplan.app's Get started. */
export const START_URL = "https://accounts.isoplan.app/start?plan=free";

/** The session's status line, after the `isoplan:` Claude Code puts before every line of the plugin's. */
export const NOT_CONNECTED_STATUS = `not connected · get started: ${START_URL}`;

/** /isoplan:connect's and /isoplan:repos's answer. */
export const NOT_CONNECTED_SENTENCE = `This computer isn't connected to an Isoplan office yet. Start one at ${START_URL}, or open your team's office in the browser and press Connect Claude Code.`;
