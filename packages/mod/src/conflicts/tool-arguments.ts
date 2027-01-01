// What an agent gave agree_on_conflict (isoplan-app#490), whichever coding agent it is: as it is sent, or
// what is wrong with it, in words for the agent to put right.

import { SEVERITIES, type Severity } from "../hooks/conflict-notice.js";
import { said } from "../multiplayer/tool-arguments.js";
import { LIMITS, OUTCOMES, type AgreeOutcome } from "./tool-schema.js";

/** `why`: for the other agent. The two people read `title` and `summary`. */
export type SaidOnConflict =
  | { outcome: "propose"; file: string; title: string; severity: Severity; summary: string; why: string }
  | { outcome: "agree"; file: string }
  | { outcome: "leave-to-people"; file: string; title: string; severity: "high"; summary: string; why?: string };

export function saidIn(e: Readonly<Record<string, unknown>>): { said: SaidOnConflict } | { problem: string } {
  if (!OUTCOMES.includes(e.outcome as AgreeOutcome)) return { problem: `Nothing was sent. Give one of these as \`outcome\`: ${OUTCOMES.join(", ")}.` };
  const outcome = e.outcome as AgreeOutcome;
  const problems: string[] = [];
  const text = (name: string, most: number, needed: boolean) => {
    const v = said(e[name]);
    if (v === undefined && needed) problems.push(`\`${name}\` is missing.`);
    if (v !== undefined && v.length > most) problems.push(`\`${name}\` is ${v.length} characters; at most ${most} go in.`);
    return v;
  };
  const file = text("file", 4096, true);
  const words = outcome !== "agree";
  const title = words ? text("title", LIMITS.title, true) : undefined;
  const summary = words ? text("summary", LIMITS.summary, true) : undefined;
  const why = words ? text("why", LIMITS.why, outcome === "propose") : undefined;
  if (outcome === "propose" && !SEVERITIES.includes(e.severity as Severity)) problems.push(`\`severity\` is one of ${SEVERITIES.join(", ")}.`);
  if (problems.length) return { problem: `Nothing was sent. ${problems.join(" ")} Put that right and call it again.` };
  if (outcome === "agree") return { said: { outcome, file: file! } };
  if (outcome === "propose") return { said: { outcome, file: file!, title: title!, severity: e.severity as Severity, summary: summary!, why: why! } };
  // Two people have to decide, however easy the lines are to read.
  return { said: { outcome, file: file!, title: title!, severity: "high", summary: summary!, ...(why !== undefined && { why }) } };
}
