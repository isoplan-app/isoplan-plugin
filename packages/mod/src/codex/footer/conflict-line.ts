// The conflict notice in the footer: whose work the session's clashed with, on what, how much, and what
// the agent did about it, which stands nowhere else and may ask the person to do something. The meter has
// the severity's colour, and says it in words too.

import { type ConflictReport, meterText, noticeText, SEVERITY_METER, SUMMARY_MAX, TITLE_MAX } from "../../hooks/conflict-notice.js";
import { theirs, together, type Piece } from "./flow.js";
import type { Color } from "./ui-tree.js";

// A person's name, or their other session's.
const WITH_COLUMNS = 60;

/** `alone`: there is nothing else for the person to see. */
export function conflictPieces(report: Omit<ConflictReport, "file">, { alone }: { alone: boolean }): Piece[] {
  const notice = noticeText({ with: theirs(report.with, WITH_COLUMNS), title: theirs(report.title, TITLE_MAX), severity: report.severity });
  const meter = together(meterText(report.severity));
  return [
    // The conversation says with whom, so what the person has yet to act on goes before that.
    { text: `${notice} ${meter}`, ...(report.severity !== "high" && { shorter: `Conflict resolved · ${theirs(report.title, TITLE_MAX)} ${meter}` }), elements: [`${notice} `, { type: "text", props: { color: SEVERITY_METER[report.severity].color as Color }, children: [meter] }], isMust: true },
    { text: theirs(report.summary, SUMMARY_MAX), ...(alone ? { isMust: true } : { canBeCut: true }) },
  ];
}
