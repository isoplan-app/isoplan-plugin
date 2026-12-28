// A session's facts for an office that may not read what it says (isoplan-app#530): its agents and files
// stay, as for any session, and only what they were asked and said goes. Its title goes too, whoever wrote
// it, since it is made from the conversation: the branch stands in, as before a session has one. The office
// server leaves the same out of what it writes to disk of a colleague's session (its multiplayer-privacy.ts).

import type { Facts } from "@isoplan/protocol";

/** Whether what a session says stays from the office at `server`, when it goes to `only` alone: null for any session no colleague joined. */
export const wordsStayFrom = (only: readonly string[] | null, server: string) => only !== null && !(only.length === 1 && only[0] === server);

export const withoutWords = (facts: Facts): Facts => ({
  ...facts,
  session: { ...facts.session, title: facts.session.branch, titleFrom: "branch" },
  reports: [],
  questions: [],
  workflows: [],
  agents: facts.agents.map(({ extra: _, ...a }) => ({ ...a, task: null, ...(a.workflow && { workflow: { id: a.workflow.id, phase: "", label: "" } }) })),
});
