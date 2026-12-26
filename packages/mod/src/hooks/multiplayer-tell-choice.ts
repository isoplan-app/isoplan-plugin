// The two choices the colleague's agent puts to its person when something came up while they were away
// (isoplan-app#530), in one place: the note that asks for them gives their words (multiplayer-notes.ts), the
// prompt says to use the note's (prompts/multiplayer-colleague.md), and what they picked is read by them here.

export const tellLabel = (owner: string) => `Tell ${owner}`;
export const LEAVE_IT_LABEL = "Leave it";

const plain = (text: string) => text.toLowerCase().replace(/\(recommended\)/g, "").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

/** Whether a question dialog was answered with that choice, and with none that tells `owner`: a no to sending anything, whatever else it asked. */
export function choseToLeaveIt(answers: object, owner: string | null): boolean {
  const given = Object.values(answers).flat().filter((a): a is string => typeof a === "string").map(plain);
  return given.includes(plain(LEAVE_IT_LABEL)) && !(owner !== null && given.includes(plain(tellLabel(owner))));
}
