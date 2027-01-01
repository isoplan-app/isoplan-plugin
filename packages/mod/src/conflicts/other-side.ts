// How the other side of a conflict is named (isoplan-app#490): to the agent that has to agree with it, and to
// the person who reads how it ended. A session of the person's own goes by its title, as it does in a conflict
// notice. The names come from the office, and so from other people: one line, and never long.

import type { ConflictOtherSide } from "@isoplan/protocol";

export type OtherSide = Pick<ConflictOtherSide, "person" | "title" | "own" | "closed">;

const NAME_MAX = 80;
const clean = (text: string) => {
  const line = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX - 1)}…` : line;
};

/** As a person reads it: `Sam`, or `your session "Fix the total"`. */
export const nameForPeople = ({ person, title, own }: OtherSide): string => (!own ? clean(person) : title ? `your session "${clean(title)}"` : "your other session");

/** As an agent reads it: `Sam's agent`, or the one in its person's other session. */
export const nameForAgents = ({ person, title, own }: OtherSide): string => (!own ? `${clean(person)}'s agent` : `the agent in your person's other session${title ? ` "${clean(title)}"` : ""}`);
