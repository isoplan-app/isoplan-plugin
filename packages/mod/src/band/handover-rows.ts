// What a session's person is told of handovers (isoplan-app#469), as rows, whichever agent draws them:
// the handovers this session can take, those that wait for a new session elsewhere, one row for each
// person and repo, and those this person made that were rejected; or, while Isoplan hasn't answered
// yet, that it is starting.

import { floorUrl } from "../lead/text.js";
import type { HandoverRejectedLine, HandoversWaitingLine } from "../lines.js";

/** A handover waiting, with the office it waits in. */
export type WaitingHandover = HandoversWaitingLine["waiting"][number] & { server: string };

/** A handover this person made that its receiver rejected. */
export type RejectedHandover = Pick<HandoverRejectedLine, "id" | "by" | "reason" | "repo">;

export type BandRow =
  | { kind: "starting" }
  | { kind: "takes"; takes: WaitingHandover[] }
  | { kind: "elsewhere"; from: string; repo: string; count: number; title?: string; link?: string; ids: string[] }
  | ({ kind: "rejected" } & RejectedHandover);

export interface BandState {
  /** The session's notices came, from the runner's answer or its lines. */
  known: boolean;
  /** The runner won't start (held off, or not installed): the status line says why, the band nothing. */
  held: boolean;
  /** The session has had a turn of the main loop, or a tool call. */
  turned: boolean;
  /** The handovers waiting, every office's. */
  waiting: WaitingHandover[];
  /** The handovers this person made that were rejected, this session was sent, and its person hasn't clicked OK on. */
  rejected: RejectedHandover[];
}

export function bandRows(s: BandState): BandRow[] {
  return [...waitingRows(s), ...s.rejected.map((r) => ({ kind: "rejected" as const, ...r }))];
}

function waitingRows(s: BandState): BandRow[] {
  if (!s.known) return s.held ? [] : [{ kind: "starting" }];
  const key = (w: WaitingHandover) => JSON.stringify([w.from, w.repo]);
  const takes = s.waiting.filter((w) => w.here && !s.turned);
  const rows: BandRow[] = takes.length ? [{ kind: "takes", takes }] : [];
  const elsewhere = new Map<string, Extract<BandRow, { kind: "elsewhere" }>>();
  for (const w of s.waiting) {
    if (takes.includes(w)) continue;
    const row = elsewhere.get(key(w));
    if (row) {
      row.count++;
      if (w.id) row.ids.push(w.id);
      delete row.link; // which of them is newest isn't known
      delete row.title;
      continue;
    }
    const link = summaryLink(w, false);
    const added = { kind: "elsewhere" as const, from: w.from, repo: w.repo, count: 1, ...(w.title && { title: w.title }), ...(link && { link }), ids: w.id ? [w.id] : [] };
    elsewhere.set(key(w), added);
    rows.push(added);
  }
  return rows;
}

/**
 * The handover's summary page: where it can be taken here, the page that takes it in this session
 * (runner/take-in-session.ts); elsewhere, its page by its id alone, which needs a sign-in.
 */
export const summaryLink = (w: WaitingHandover, canTake: boolean): string | undefined =>
  (canTake && w.link) || (w.id ? `${floorUrl(w.server)}handover?${new URLSearchParams({ id: w.id })}` : undefined);

/** After BAND_LABEL, while Isoplan hasn't answered yet. */
export const STARTING_TEXT = "starting…";
/** The first row of the handover shown, `at` of `of`, before its See summary. */
export const takeText = (w: WaitingHandover, at: number, of: number) => `Handover from ${w.from} · ${w.title ? `${w.title} · ` : ""}${w.repo} · ${at}/${of}`;
/** Before the row's See summary, when it has one. */
export const elsewhereText = (row: Extract<BandRow, { kind: "elsewhere" }>) =>
  row.count === 1 ? `Handover from ${row.from} waiting: ${row.title ? `${row.title} · ` : ""}start a new session in ${row.repo} to take it` : `${row.count} handovers from ${row.from} waiting: start a new session in ${row.repo} to take one`;
/** That a handover this person made was rejected, as the band and the lead's note say it. */
export const rejectionWords = (row: RejectedHandover) => `${row.by} rejected your handover in ${row.repo}${row.reason ? `: "${row.reason}"` : ""}`;
