// The words of the handover menu (handover-menu.ts): what opens it in Claude Code, its header, its
// choices and the questions two of them ask, and its keys there. Its header names the handover shown,
// and a line under it says where that one can be taken.

import type { WaitingHandover } from "./handover-rows.js";

/** The collapsed band's second row in Claude Code: 0 twice in an empty prompt opens the menu (Options too, where a click reaches it). */
export const OPTIONS_HINT = "press 0 twice for options";
/** In its place for DOUBLE_TAP_MS after one 0. */
export const ARMED_HINT = "press 0 again…";
export const DOUBLE_TAP_MS = 2000;
export const OPTIONS_LABEL = "Options";
export const OK_LABEL = "OK";
export const SUMMARY_LABEL = "See summary";
/** The menu's way to the summary where a link can't be clicked: the system opens it in the browser. */
export const OPEN_SUMMARY_LABEL = "Open summary";
/** In place of the hint once an action went on, until what came of it. */
export const TAKING_TEXT = "Taking…";
export const REJECTING_TEXT = "Rejecting…";

/** The menu's header for the handover shown, before its `X/Y`. */
export const menuTitle = (w: WaitingHandover) => `${w.title ? `${w.title} — from ${w.from}` : `Handover from ${w.from}`} · ${w.repo}`;
/** Under the header: where the handover can be taken. */
export const menuDetail = (w: WaitingHandover, canTake: boolean) => (canTake ? "Take it to start its work in this session" : `Start a new session in ${w.repo} to take it`);
/** The menu's header with no handover waiting, over the rejections. */
export const NOTICES_TITLE = "Your handovers that were rejected";
export const PREVIOUS_LABEL = "‹";
export const NEXT_LABEL = "›";
/** The choice in their place, in a menu with neither arrows nor buttons. */
export const NEXT_HANDOVER_LABEL = "Next handover";
export const TAKE_LABEL = "Take it";
export const REJECT_LABEL = "Reject";
export const REMIND_LATER_LABEL = "Remind me later";
/** Dismisses every rejection the band shows. */
export const DISMISS_LABEL = "Dismiss rejection notices";
export const CLOSE_LABEL = "Close";
export const BACK_LABEL = "Back";
/** Reject asks again, No first, so Enter at once keeps the handover. */
export const rejectQuestion = (w: WaitingHandover) => (w.title ? `Reject "${w.title}"?` : `Reject the handover from ${w.from}?`);
export const KEEP_LABEL = "No, keep it";
export const CONFIRM_REJECT_LABEL = "Yes, reject";
export const remindQuestion = (w: WaitingHandover) => `Remind me about ${w.title ? `"${w.title}"` : `the handover from ${w.from}`} in:`;
/** The menu's keys, on the terminal, which takes them at the prompt while the menu is open; ←/→ only with more than one handover. */
export const menuKeys = (stepping: boolean) => `${stepping ? "←/→ handover · " : ""}↑/↓ choose · Enter select · Esc close`;
