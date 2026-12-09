// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: one per
// handover waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in the
// handover's repo, which hasn't had a turn, can take it there, a row each, with the take code when
// the same person has handed over more than one in that repo; any other says where to take it, one
// row for each person and repo, linking the handover's page when there is only one.

import { floorUrl } from "../lead/text.js";
import type { HandoversWaitingLine } from "../lines.js";

/** A handover waiting, with the office it waits in. */
type Waiting = HandoversWaitingLine["waiting"][number] & { server: string };

export type BandRow =
  | { kind: "starting" }
  | ({ kind: "take"; showCode: boolean } & Waiting)
  | { kind: "elsewhere"; from: string; repo: string; count: number; link?: string };

export interface BandState {
  /** The session's notices came, from the runner's answer or its lines. */
  known: boolean;
  /** The runner won't start (held off, or not installed): the status line says why, the band nothing. */
  held: boolean;
  /** The session has had a turn of the main loop, or a tool call. */
  turned: boolean;
  /** The handovers waiting, every office's. */
  waiting: Waiting[];
}

export function bandRows(s: BandState): BandRow[] {
  if (!s.known) return s.held ? [] : [{ kind: "starting" }];
  const take = (w: Waiting) => w.here && !s.turned;
  const key = (w: Waiting) => JSON.stringify([w.from, w.repo]);
  const takes = new Map<string, number>();
  for (const w of s.waiting) if (take(w)) takes.set(key(w), (takes.get(key(w)) ?? 0) + 1);
  const rows: BandRow[] = [];
  const elsewhere = new Map<string, Extract<BandRow, { kind: "elsewhere" }>>();
  for (const w of s.waiting) {
    if (take(w)) {
      rows.push({ kind: "take", showCode: takes.get(key(w))! > 1, ...w });
      continue;
    }
    const row = elsewhere.get(key(w));
    if (row) {
      row.count++;
      delete row.link; // which of them is newest isn't known
      continue;
    }
    const added = { kind: "elsewhere" as const, from: w.from, repo: w.repo, count: 1, ...(w.id ? { link: `${floorUrl(w.server)}handover?${new URLSearchParams({ id: w.id })}` } : {}) };
    elsewhere.set(key(w), added);
    rows.push(added);
  }
  return rows;
}

export const STARTING_TEXT = "Isoplan is starting…";
/** Before the row's Take it and See summary. */
export const takeText = (row: Extract<BandRow, { kind: "take" }>) => `Handover from ${row.from} · ${row.repo} · ${row.showCode ? `${row.code} · ` : ""}`;
/** Before the row's See summary, when it has one. */
export const elsewhereText = (row: Extract<BandRow, { kind: "elsewhere" }>) =>
  row.count === 1 ? `Handover from ${row.from} waiting: start a new session in ${row.repo} to take it` : `${row.count} handovers from ${row.from} waiting: start a new session in ${row.repo} to take one`;
export const TAKE_LABEL = "Take it";
export const SUMMARY_LABEL = "See summary";
