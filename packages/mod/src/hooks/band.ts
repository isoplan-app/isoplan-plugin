// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: one per
// handover waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in the
// handover's repo, which hasn't had a turn, can take it there; any other says where to take it.

import type { HandoversWaitingLine } from "../lines.js";

type Waiting = HandoversWaitingLine["waiting"][number];

export type BandRow = { kind: "starting" } | ({ kind: "take" } & Waiting) | ({ kind: "elsewhere" } & Waiting);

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
  return s.waiting.map((w) => ({ kind: w.here && !s.turned ? "take" : "elsewhere", ...w }));
}

export const STARTING_TEXT = "Isoplan is starting…";
/** Before the row's Take it and See summary. */
export const takeText = (w: Pick<Waiting, "from" | "repo">) => `Handover from ${w.from} · ${w.repo} · `;
export const elsewhereText = (w: Pick<Waiting, "from" | "repo">) => `Handover from ${w.from} waiting: start a new session in ${w.repo} to take it`;
export const TAKE_LABEL = "Take it";
export const SUMMARY_LABEL = "See summary";
