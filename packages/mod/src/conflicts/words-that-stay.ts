// What goes to the other side of a conflict in place of an agent's own words, when those may not leave its
// session (isoplan-app#530, ADR 0004): once a colleague joined it, whatever its agent writes can repeat that
// colleague or its person, and the other side is a third person's, or another office's. Its lines go as any
// agent's do, with how serious it was; only the title, the summary and the why are Isoplan's.

import path from "node:path";
import type { SaidOnConflict } from "./tool-arguments.js";
import { LIMITS } from "./tool-schema.js";

const SUMMARY = {
  propose: "The lines keep both changes.",
  "leave-to-people": "The two agents found no lines that keep both changes.",
};
const WHY = "Written by Isoplan: that agent's session is private to its person, so why it chose these lines isn't passed on. Go by the lines themselves.";

/** What is sent for what the agent said. */
export function withoutItsWords(said: SaidOnConflict): SaidOnConflict {
  if (said.outcome === "agree") return said;
  const name = path.basename(said.file);
  const title = name.length > LIMITS.title ? `${name.slice(0, LIMITS.title - 1)}…` : name;
  if (said.outcome === "propose") return { ...said, title, summary: SUMMARY.propose, why: WHY };
  const { why: _, ...left } = said;
  return { ...left, title, summary: SUMMARY["leave-to-people"] };
}

/** What its agent is told of that, after what came of the call. */
export const wordsStayed = ({ outcome }: SaidOnConflict): string =>
  outcome === "agree" ? "" : ` Only ${outcome === "propose" ? "the lines were" : "that was"} sent, and none of what you wrote: a colleague joined this session, or may have, so your words stay in it.${outcome === "leave-to-people" ? " Tell your person what there is to decide." : ""}`;
