// The conflict notice in the footer: whose work the session's clashed with, on what, how much, and what
// the agent did about it. The meter has the severity's colour, and says it in words too.

import { type ConflictReport, meterText, noticeText, SEVERITY_METER } from "../../hooks/conflict-notice.js";
import { theirs, together, type Piece } from "./flow.js";
import type { Color } from "./ui-tree.js";

const NAME_COLUMNS = 40;

export function conflictPieces(report: ConflictReport): Piece[] {
  const notice = noticeText({ with: theirs(report.with, NAME_COLUMNS), title: theirs(report.title, NAME_COLUMNS) });
  const meter = together(meterText(report.severity));
  return [
    { text: `${notice} ${meter}`, elements: [`${notice} `, { type: "text", props: { color: SEVERITY_METER[report.severity].color as Color }, children: [meter] }], isMust: true },
    { text: theirs(report.summary, Infinity), canBeCut: true },
  ];
}
