// How a conflict stands, as its two people read it (isoplan-app#490, ADR 0017): one line, in whichever coding
// agent, and the one sentence an agent wrote for them. Nothing here was written for an agent.

import type { ConflictNoticeLine } from "./lines.js";

/** One line, with nothing in it a terminal would act on. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

/** `text`: the line, after "Isoplan · ". `summary`: what the lines do now, or what there is to decide; none where nothing is decided yet. */
export function wordsForPeople({ how, with: who, own, title: about, severity, summary: said }: ConflictNoticeLine): { text: string; summary?: string } {
  const [title, summary] = [oneLine(about), oneLine(said)];
  const ask = own ? "decide which of the two stays." : `talk to ${who} about it.`;
  if (how === "no-answer") return { text: `Conflict with ${who} · ${title} · not resolved yet: ${own ? "its" : `${who}'s`} agent hasn't answered` };
  if (how === "session-closed") return { text: `Conflict with ${who} · ${title} · ${own ? "that" : `${who}'s`} session is closed: ${ask}`, summary };
  if (how === "for-people" || severity === "high") return { text: `Conflict with ${who} · ${title} · high severity: ${ask}`, summary };
  return { text: `Conflict resolved with ${own ? who : `${who}'s agent`} · ${title} · ${severity}`, summary };
}
