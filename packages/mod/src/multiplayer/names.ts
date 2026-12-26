// People's names, wherever this computer puts one into a session (isoplan-app#530): the runner's answers
// (answer-text.ts) and the lines the hooks module takes in (hooks/multiplayer-names.ts). Someone else chose
// the name they signed in with, and it goes into notes for the agent and lines in the terminal outside any
// quote. So each is made one plain line of a bounded length first: a name can neither begin a line of its
// own, nor hold anything a terminal acts on.

/** The most of a name that is shown. */
const MAX_NAME_LENGTH = 80;

/** Someone else's sentence on one line, with no control or format characters. */
export const onOneLine = (text: string) => text.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim();

/** A person's name on one line, with no control or format characters. */
export const cleanName = (name: string) => [...onOneLine(name)].slice(0, MAX_NAME_LENGTH).join("").trim() || "Someone";
