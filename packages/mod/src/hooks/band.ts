// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: the
// handovers waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in a
// handover's repo, which hasn't had a turn, can take it there: those handovers show one at a time, in
// two rows, the first naming the one shown (with its title and `X/Y`), the second its controls, with
// previous and next on 4 and 6 (the numpad's left and right) when there is more than one. Any other
// session says where to take them, one line for each person and repo, linking the handover's page and
// naming its title when there is only one. Below them, each handover this person made that its
// receiver rejected, which this session alone was sent, until its person clicks OK. All of it sits in
// one box with a round border in Isoplan blue, its first row led by a blue `Isoplan`, so it stands
// out as Isoplan's notice; the text inside keeps the terminal's colour.
//
// The terminal reports clicks only in its fullscreen layout: on its main screen (`tui` default) a
// click on a Button never reaches Claude Code. So every button has a digit, which a bare digit in an
// empty prompt presses: the handover shown, 1 Take it, 2 reject, 0 later, 4 previous, 6 next; the
// rejections' OKs the digits left, in order. Reject asks again before it rejects, and later asks when
// to remind its person, in place of the second row, from config.json's choices; a pick hides the
// handover in every session on this machine until then (the runner's runner/reminders.json). In a
// session that can't take them, `0: later` ends the last line and the menu stands in for the band.

import { floorUrl } from "../lead/text.js";
import type { HandoverRejectedLine, HandoversWaitingLine } from "../lines.js";

/** A handover waiting, with the office it waits in. */
type Waiting = HandoversWaitingLine["waiting"][number] & { server: string };

export type BandRow =
  | { kind: "starting" }
  | { kind: "takes"; takes: Waiting[] }
  | { kind: "elsewhere"; from: string; repo: string; count: number; title?: string; link?: string; ids: string[] }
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
  const key = (w: Waiting) => JSON.stringify([w.from, w.repo]);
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
    const added = { kind: "elsewhere" as const, from: w.from, repo: w.repo, count: 1, ...(w.title && { title: w.title }), ...(w.id ? { link: `${floorUrl(w.server)}handover?${new URLSearchParams({ id: w.id })}` } : {}), ids: w.id ? [w.id] : [] };
    elsewhere.set(key(w), added);
    rows.push(added);
  }
  return rows;
}

/** What leads the band's first row, in Isoplan blue, so the band reads as Isoplan's and not as the last message. */
export const BAND_LABEL = "Isoplan";
/** After BAND_LABEL, while Isoplan hasn't answered yet. */
export const STARTING_TEXT = "starting…";
/** Isoplan blue, for the band's border and label: the darker on a light Claude Code theme, the lighter on any other, an unknown one too. */
export const ISOPLAN_BLUE = { light: "#2e64c8", dark: "#7aa7f5" } as const;
/** The blue for a Claude Code theme's name (`light`, `light-daltonized`, `dark-ansi`…), the dark theme's when it isn't known. */
export const isoplanBlue = (theme: unknown) => (typeof theme === "string" && theme.startsWith("light") ? ISOPLAN_BLUE.light : ISOPLAN_BLUE.dark);
/** The first row of the handover shown, `at` of `of`, before its See summary. */
export const takeText = (w: Waiting, at: number, of: number) => `Handover from ${w.from} · ${w.title ? `${w.title} · ` : ""}${w.repo} · ${at}/${of}`;
/** Before the row's See summary, when it has one. */
export const elsewhereText = (row: Extract<BandRow, { kind: "elsewhere" }>) =>
  row.count === 1 ? `Handover from ${row.from} waiting: ${row.title ? `${row.title} · ` : ""}start a new session in ${row.repo} to take it` : `${row.count} handovers from ${row.from} waiting: start a new session in ${row.repo} to take one`;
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
/** The band's buttons each have a digit, 0 to 9: a bare digit in an empty prompt presses one. */
export const MAX_HOTKEY = 9;
/** The handover shown's buttons' digits: the rejections' OKs take the others. */
export const TAKE_HOTKEY = "1";
export const REJECT_HOTKEY = "2";
export const PREVIOUS_HOTKEY = "4";
export const NEXT_HOTKEY = "6";
export const PREVIOUS_LABEL = "‹ previous";
export const NEXT_LABEL = "next ›";
/** A row's reject asks first: its row becomes this question, which goes back by itself after REJECT_CONFIRM_MS. */
export const rejectQuestionText = (w: Waiting) => (w.title ? `Reject "${w.title}"? ` : `Reject the handover from ${w.from}? `);
export const CONFIRM_REJECT_LABEL = "Yes, reject";
export const KEEP_LABEL = "No, keep it";
export const REJECT_CONFIRM_MS = 10000;
/** Opens the remind-me-later menu, on the band's hotkey 0. */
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
