// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: one per
// handover waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in the
// handover's repo, which hasn't had a turn, can take it there, a row each, with the take code when
// the same person has handed over more than one in that repo; any other says where to take it, one
// row for each person and repo, linking the handover's page when there is only one. A take row can
// be rejected there too, where its office takes that. Below them, each handover this person made that
// its receiver rejected, which this session alone was sent, until its person clicks OK.
//
// The terminal reports clicks only in its fullscreen layout: on its main screen (`tui` default) a
// click on a Button never reaches Claude Code. The band's buttons are numbered 1 to 9 in order, a bare
// digit in an empty prompt pressing one, and on the main screen a take row past the ninth button
// names the command that takes it. A take row reads Take it, See summary, reject, in that order: Take
// it the one to press, reject dim and last, and asking again before it rejects.
//
// The last handover row ends with `0: later`: the band becomes one row asking when to remind its
// person of the handovers shown, from config.json's choices, until one is picked, `0: back`, or
// REMIND_MENU_MS. A pick hides those handovers in every session on this machine until then (the
// runner's runner/reminders.json).

import { floorUrl } from "../lead/text.js";
import type { HandoverRejectedLine, HandoversWaitingLine } from "../lines.js";

/** A handover waiting, with the office it waits in. */
type Waiting = HandoversWaitingLine["waiting"][number] & { server: string };

export type BandRow =
  | { kind: "starting" }
  | ({ kind: "take"; showCode: boolean } & Waiting)
  | { kind: "elsewhere"; from: string; repo: string; count: number; link?: string; ids: string[] }
  | ({ kind: "rejected" } & Rejected);

/** A handover this person made that its receiver rejected. */
type Rejected = Pick<HandoverRejectedLine, "id" | "by" | "reason" | "repo">;

export interface BandState {
  /** The session's notices came, from the runner's answer or its lines. */
  known: boolean;
  /** The runner won't start (held off, or not installed): the status line says why, the band nothing. */
  held: boolean;
  /** The session has had a turn of the main loop, or a tool call. */
  turned: boolean;
  /** The handovers waiting, every office's. */
  waiting: Waiting[];
  /** The handovers this person made that were rejected, this session was sent, and its person hasn't clicked OK on. */
  rejected: Rejected[];
}

export function bandRows(s: BandState): BandRow[] {
  return [...waitingRows(s), ...s.rejected.map((r) => ({ kind: "rejected" as const, ...r }))];
}

function waitingRows(s: BandState): BandRow[] {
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
      if (w.id) row.ids.push(w.id);
      delete row.link; // which of them is newest isn't known
      continue;
    }
    const added = { kind: "elsewhere" as const, from: w.from, repo: w.repo, count: 1, ...(w.id ? { link: `${floorUrl(w.server)}handover?${new URLSearchParams({ id: w.id })}` } : {}), ids: w.id ? [w.id] : [] };
    elsewhere.set(key(w), added);
    rows.push(added);
  }
  return rows;
}

export const STARTING_TEXT = "Isoplan is starting…";
/** Before the row's Take it, Reject and See summary. */
export const takeText = (row: Extract<BandRow, { kind: "take" }>) => `Handover from ${row.from} · ${row.repo} · ${row.showCode ? `${row.code} · ` : ""}`;
/** Before the row's See summary, when it has one. */
export const elsewhereText = (row: Extract<BandRow, { kind: "elsewhere" }>) =>
  row.count === 1 ? `Handover from ${row.from} waiting: start a new session in ${row.repo} to take it` : `${row.count} handovers from ${row.from} waiting: start a new session in ${row.repo} to take one`;
/** That a handover this person made was rejected, as the band and the lead's note say it. */
export const rejectionWords = (row: Rejected) => `${row.by} rejected your handover in ${row.repo}${row.reason ? `: "${row.reason}"` : ""}`;
/** Before the row's OK. */
export const rejectedText = (row: Rejected) => `${rejectionWords(row)} · `;
export const TAKE_LABEL = "Take it";
/** Last on its row, lowercase and dim: the secondary action, which asks again before it rejects. */
export const REJECT_LABEL = "reject";
export const OK_LABEL = "OK";
export const SUMMARY_LABEL = "See summary";
/** In place of a row's buttons once pressed, until what came of it. */
export const TAKING_TEXT = "Taking…";
export const REJECTING_TEXT = "Rejecting…";
/** The band's buttons are numbered in order across its rows, 1 to 9: a bare digit in an empty prompt presses one. */
export const MAX_HOTKEY = 9;
/** A row's reject asks first: its row becomes this question, which goes back by itself after REJECT_CONFIRM_MS. */
export const rejectQuestionText = (row: Extract<BandRow, { kind: "take" }>) => `Reject the handover from ${row.from}? `;
export const CONFIRM_REJECT_LABEL = "Yes, reject";
export const KEEP_LABEL = "No, keep it";
export const REJECT_CONFIRM_MS = 10000;
/**
 * After a take row's buttons on the terminal's main screen, where a click never reaches Claude Code
 * (it turns the mouse on only in its fullscreen layout), when the row is past the ninth button and so
 * has no digit: the command that takes it.
 */
export const takeCommandText = (code: string) => ` · or type /isoplan:take ${code}`;

/** Last on the last handover row, on the band's hotkey 0: opens the remind-me-later menu. */
export const REMIND_LATER_HOTKEY = "0";
export const REMIND_LATER_LABEL = "later";
/** The menu's way out, on 0 too; it also goes by itself after REMIND_MENU_MS. */
export const BACK_LABEL = "back";
export const REMIND_MENU_MS = 30000;
/** Before the menu's choices. */
export const remindMenuText = (count: number) => `Remind me about ${count === 1 ? "this handover" : "these handovers"} in: `;

/** One remind-me-later choice: its label, and when it ends for a press at `now` (ms). */
export interface RemindLaterChoice {
  label: string;
  until(now: number): number;
}

/** config.json's choices, at most MAX_HOTKEY of them: each of `minutes` from the press, then tomorrow at `tomorrowHour`, local time. */
export function remindLaterChoices(minutes: readonly number[], tomorrowHour: number): RemindLaterChoice[] {
  const after = minutes.filter((m) => Number.isFinite(m) && m > 0).map((m) => ({ label: durationLabel(m), until: (now: number) => now + m * 60000 }));
  const tomorrow = {
    label: `tomorrow ${Math.floor(tomorrowHour)}:${String(Math.round((tomorrowHour % 1) * 60)).padStart(2, "0")}`,
    until: (now: number) => {
      const at = new Date(now);
      at.setDate(at.getDate() + 1);
      at.setHours(Math.floor(tomorrowHour), Math.round((tomorrowHour % 1) * 60), 0, 0);
      return at.getTime();
    },
  };
  return [...after.slice(0, MAX_HOTKEY - 1), tomorrow];
}

// 15 min, 1 hour, 4 hours; under a minute (a short test duration) in seconds.
function durationLabel(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${minutes} min`;
}
