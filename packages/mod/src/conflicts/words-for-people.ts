// How a conflict stands, as its two people read it (isoplan-app#490, ADR 0017): one line, in whichever coding
// agent, and the one sentence an agent wrote for them. Nothing here was written for an agent.

import type { ConflictNoticeLine } from "./lines.js";

/** One line, with nothing in it a terminal would act on. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

export interface WordsForPeople {
  /** The line, after "Isoplan · ". */
  text: string;
  /** The same without its severity, which a place that has colours draws as a meter: only where nothing is left to do. */
  resolved?: string;
  /** What the lines do now, what an agent proposed they do, or what there is to decide; none where nothing is decided yet. */
  summary?: string;
}

export function wordsForPeople({ how, with: who, own, title: about, severity, summary: said, proposedBy }: ConflictNoticeLine): WordsForPeople {
  const title = oneLine(about);
  const theirs = own ? "its agent" : `${who}'s agent`;
  const yours = own ? "this session's agent" : "your agent";
  const ask = own ? "decide which of the two stays." : `talk to ${who} about it.`;
  const summary = proposedBy && oneLine(said) ? capitalised(`${proposedBy === "them" ? theirs : yours} proposed: ${oneLine(said)}`) : oneLine(said);
  const conflict = `Conflict with ${who} · ${title}`;
  if (how === "no-answer") return { text: `${conflict} · not resolved yet: ${theirs} hasn't answered` };
  const sentence = summary ? { summary } : {};
  if (how === "never-answered") return { text: `${conflict} · not resolved: ${proposedBy === "them" ? yours : theirs} hasn't answered. ${capitalised(ask)}`, ...sentence };
  if (how === "session-closed") return { text: `${conflict} · ${own ? "that" : `${who}'s`} session is closed: ${ask}`, ...sentence };
  if (how === "for-people") return { text: `${conflict} · high severity: ${ask}`, ...sentence };
  const resolved = `Conflict resolved with ${own ? who : theirs} · ${title}`;
  if (severity === "high") return { text: `${resolved} · high severity: check it ${own ? "yourself" : `with ${who}`}.`, ...sentence };
  return { text: `${resolved} · ${severity}`, resolved, ...sentence };
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
