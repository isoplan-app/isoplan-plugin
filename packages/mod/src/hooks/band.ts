// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: the
// handovers waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in a
// handover's repo, which hasn't had a turn, can take it there: those handovers show one at a time, in
// two rows, the first naming the one shown (with its title and `X/Y`), the second how to open the
// menu. Any other session says where to take them, one line for each person and repo, linking the
// handover's page and naming its title when there is only one. Below them, each handover this person
// made that its receiver rejected, which this session alone was sent, until its person dismisses it:
// OK beside it where a click reaches it, or OK in the menu once no handover waits. All of it sits in
// one box with a round border in Isoplan blue, its first row led by a blue `Isoplan`, so it stands
// out as Isoplan's notice; the text inside keeps the terminal's colour.
//
// The band holds no choices until its person asks: the second row says to press 0 twice, which
// opens the menu in the band itself (Options too, where a click reaches it). The band can't take the
// keyboard ($.ui.focus is refused where the person didn't put it there), and a bare digit in the
// prompt types there, so the menu is driven from the prompt: 0 typed twice into the empty box opens
// it and clears the box, and while it is open the prompt's arrows, Enter and Escape are the menu's
// (← and → step between handovers). Its choices: take the handover shown (only in a fresh session in
// its repo), open its summary in the browser (a link in the band isn't clickable in every terminal, and
// is drawn only where it is: terminal-links.ts), reject it (asked again, No first), be reminded of it later (config.json's choices; a
// pick hides it in every session on this machine until then, the runner's runner/reminders.json),
// dismiss the rejections, or close. Where a click reaches a Button, each choice and ‹ › are Buttons.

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
export const summaryLink = (w: Waiting, canTake: boolean): string | undefined =>
  (canTake && w.link) || (w.id ? `${floorUrl(w.server)}handover?${new URLSearchParams({ id: w.id })}` : undefined);

// The offer to make a profile (profile-offer.ts, isoplan-app#531), once, below everything else.
/** What it says, with how many sessions this computer has counted. */
export const profileOfferText = (sessions: number) => `${sessions.toLocaleString("en-US")} ${sessions === 1 ? "session" : "sessions"} with your coding agents so far. See them add up on a profile.`;
/** Its first choice: the person's profile page, in the browser. The floor's menu says the same. */
export const PROFILE_LABEL = "Your profile";
/** On the terminal, under its two choices once they are open. */
export const profileKeys = "↑/↓ choose · Enter select · Esc close";
/** In the transcript, when the browser didn't open. */
export const profileNotOpenedText = (why: string, url: string) => `Isoplan: your profile page couldn't be opened in your browser (${why}). It is at ${url}`;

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
/** The collapsed band's second row: 0 twice in an empty prompt opens the menu (Options too, where a click reaches it). */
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

// The menu, drawn in the band once opened: a header naming the handover (‹ › stepping), a dim line
// on where it can be taken, a list of choices with ❯ on the one Enter picks, and the keys.
/** The menu's header for the handover shown, before its `X/Y`. */
export const menuTitle = (w: Waiting) => `${w.title ? `${w.title} — from ${w.from}` : `Handover from ${w.from}`} · ${w.repo}`;
/** Under the header: where the handover can be taken. */
export const menuDetail = (w: Waiting, canTake: boolean) => (canTake ? "Take it to start its work in this session" : `Start a new session in ${w.repo} to take it`);
/** The menu's header with no handover waiting, over the rejections. */
export const NOTICES_TITLE = "Your handovers that were rejected";
export const PREVIOUS_LABEL = "‹";
export const NEXT_LABEL = "›";
export const TAKE_LABEL = "Take it";
export const REJECT_LABEL = "Reject";
export const REMIND_LATER_LABEL = "Remind me later";
/** Dismisses every rejection the band shows. */
export const DISMISS_LABEL = "Dismiss rejection notices";
export const CLOSE_LABEL = "Close";
export const BACK_LABEL = "Back";
/** Reject asks again, No first, so Enter at once keeps the handover. */
export const rejectQuestion = (w: Waiting) => (w.title ? `Reject "${w.title}"?` : `Reject the handover from ${w.from}?`);
export const KEEP_LABEL = "No, keep it";
export const CONFIRM_REJECT_LABEL = "Yes, reject";
export const remindQuestion = (w: Waiting) => `Remind me about ${w.title ? `"${w.title}"` : `the handover from ${w.from}`} in:`;
/** The menu's keys, on the terminal, which takes them at the prompt while the menu is open; ←/→ only with more than one handover. */
export const menuKeys = (stepping: boolean) => `${stepping ? "←/→ handover · " : ""}↑/↓ choose · Enter select · Esc close`;
/** The most remind-me-later choices the menu lists, Back aside. */
export const MAX_CHOICES = 4;

/** One remind-me-later choice: its label, and when it ends for a press at `now` (ms). */
export interface RemindLaterChoice {
  label: string;
  until(now: number): number;
}

/** config.json's choices, at most MAX_CHOICES of them: each of `minutes` from the press, then tomorrow at `tomorrowHour`, local time. */
export function remindLaterChoices(minutes: readonly number[], tomorrowHour: number): RemindLaterChoice[] {
  const after = minutes.filter((m) => Number.isFinite(m) && m > 0).map((m) => ({ label: durationLabel(m), until: (now: number) => now + m * 60000 }));
  const tomorrow = {
    label: `Tomorrow ${Math.floor(tomorrowHour)}:${String(Math.round((tomorrowHour % 1) * 60)).padStart(2, "0")}`,
    until: (now: number) => {
      const at = new Date(now);
      at.setDate(at.getDate() + 1);
      at.setHours(Math.floor(tomorrowHour), Math.round((tomorrowHour % 1) * 60), 0, 0);
      return at.getTime();
    },
  };
  return [...after.slice(0, MAX_CHOICES - 1), tomorrow];
}

// 15 min, 1 hour, 4 hours; under a minute (a short test duration) in seconds.
function durationLabel(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${minutes} min`;
}

// The settings menu (isoplan-app#513), opened by /isoplan:settings, /isoplan:menu, /isoplan:people or
// /isoplan:repos and drawn in the band as the handover menu is, driven by the same keys, with ← or
// Back between its levels. It lists each office this computer is connected to; in one, an admin has
// Repos and People, and a member is told whom to ask.
export const SETTINGS_TITLE = "Settings";
/** An office in the menu's list, marked with the person's role there, or why there is none. */
export const officeRow = (office: string, mark: "admin" | "member" | "not-paired" | "unreachable" | "too-old") =>
  `${office} · ${{ admin: "admin", member: "member", "not-paired": "not connected", unreachable: "can't reach", "too-old": "needs updating" }[mark]}`;
export const ADD_REPO_LABEL = "Add repo";
export const ADD_REPO_TITLE = "Add a repo to which office?";
export const ADD_OFFICE_LABEL = "Add office…";
export const ADD_OFFICE_TITLE = "Add office";
export const ADD_OFFICE_TEXT = "Make a new office here, then connect this computer to it:";
export const SIGN_UP_URL = "https://accounts.isoplan.app/start";
/** With no office on this computer (isoplan-app#526): each opens its page in the browser, only on a pick. */
export const START_OFFICE_LABEL = "Start an office";
export const CONNECT_FROM_OFFICE_LABEL = "Connect from my office";
export const OPENED_TEXT = "Opened in your browser.";
export const notOpenedText = (why: string) => `Couldn't open your browser (${why}). Open this link instead:`;
export const addToTitle = (office: string) => `Add a repo to ${office}`;
export const thisRepoLabel = (repo: string) => `This repo (${repo})`;
export const TYPE_REPO_LABEL = "Type a repo…";
export const TYPE_REPO_HINT = "Type its git remote URL, or host/owner/repo, then Enter.";
export const repoField = (typed: string) => `Repo: ${typed}▏`;
export const CHECK_REPO_LABEL = "Check repo";
export const NO_REPO_TEXT = "Type a repo first.";
export const CHECKING_TEXT = "Checking…";
export const CANCEL_LABEL = "Cancel";
/** What a settings command says as it opens the menu. */
export const SETTINGS_OPENED_TEXT = "Settings are open in the Isoplan band above the prompt.";
export const REPOS_LABEL = "Repos";
export const PEOPLE_LABEL = "People";
export const LOADING_TEXT = "Loading…";
export const SAVING_TEXT = "Saving…";
/** A section's label, with its office's when the computer has more than one. */
export const sectionLabel = (section: string, office: string, several: boolean) => (several ? `${section} · ${office}` : section);
/** A member's line: settings are an admin's. */
export const needsAdminText = (office: string, admins: readonly string[], several: boolean) =>
  `${several ? `${office}: c` : "C"}hanging settings needs an admin${admins.length ? `: ask ${admins.join(" or ")}` : ""}.`;
export const notPairedText = (office: string) => `This computer isn't connected to ${office}: press Connect Claude Code on the floor.`;
export const unreachableText = (office: string) => `Couldn't reach ${office}: try again in a moment.`;
/** A repo in the Repos list, with its office, and whether it is this session's. */
export const repoRow = (repo: string, office: string, here: boolean, severalOffices: boolean) => `${repo}${severalOffices ? ` · ${office}` : ""}${here ? " (this repo)" : ""}`;
export const addRepoLabel = (repo: string, office: string, severalOffices: boolean) => (severalOffices ? `Add ${repo} to ${office}` : `Add ${repo}`);
export const NO_REPOS_TEXT = "No repos yet.";
export const removeRepoLabel = (office: string) => `Remove from ${office}`;
export const removeRepoQuestion = (repo: string, office: string) => `Take ${repo} out of ${office}? What the office kept of it goes too.`;
export const KEEP_REPO_LABEL = "No, keep it";
export const CONFIRM_REMOVE_LABEL = "Yes, remove";
/** A person in the People list. */
export const personRow = (p: { email: string; name: string | null; role: string; state: string }) => `${p.name ?? p.email} · ${p.role} · ${p.state}`;
export const INVITE_LABEL = "Invite someone";
export const INVITE_TITLE = "Invite by email";
export const INVITE_HINT = "Type their email, then Enter.";
export const emailField = (typed: string) => `Email: ${typed}▏`;
export const MAKE_LINK_LABEL = "Make invite link";
export const NEW_LINK_LABEL = "New invite link";
export const REVOKE_LABEL = "Revoke";
export const REMOVE_PERSON_LABEL = "Remove";
export const revokeQuestion = (who: string) => `Revoke ${who}? They can't sign in until a new invite link is used.`;
export const removePersonQuestion = (who: string) => `Remove ${who} from the office?`;
export const CONFIRM_REVOKE_LABEL = "Yes, revoke";
export const KEEP_PERSON_LABEL = "No, keep them";
export const NO_EMAIL_TEXT = "Type an email first.";
/** The offer to add a repo the office doesn't take (isoplan-app#515), in the band. */
export const offerQuestion = (repo: string, office: string) => `Add ${repo} to ${office}?`;
export const OFFER_DETAIL = "Nothing of this repo reaches the office until it's added.";
export const ADD_LABEL = "Add";
export const addToLabel = (office: string) => `Add to ${office}`;
export const NOT_NOW_LABEL = "Not now";
/** What the command says when it waits for the band's offer. */
export const offerCommandText = (repo: string, office: string) => `${repo} isn't in ${office} yet: add it in the Isoplan band above the prompt.`;
/** What the command says to a member in a repo the office doesn't take. */
export const askAdminText = (repo: string, admins: readonly string[]) => `${repo} isn't in the office yet: ask ${admins.length ? admins.join(" or ") : "an admin"} to add it.`;
/** The settings menu's keys, on the terminal. */
export const settingsKeys = (back: boolean) => `↑/↓ choose · Enter select${back ? " · ← back" : ""} · Esc close`;
