// Whether a session is fresh enough to take a handover in (isoplan-app#469): no turn yet, a prompt of
// its person's or a reply. What else a transcript holds at its start doesn't count: a SessionStart
// hook's output and other notices aren't messages, and a local command (`/reload-plugins`, `/config`)
// is recorded as a user message wrapped in these tags.

const LOCAL_COMMAND = /^\s*<(command-name|command-message|local-command-[a-z]+)>/;

/** Whether a message, by its role and text, is a turn: an assistant's, or a user's that isn't a local command. */
export const isTurn = (role: string, text: string) => role === "assistant" || (role === "user" && !LOCAL_COMMAND.test(text));
