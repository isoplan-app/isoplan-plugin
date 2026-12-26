// What Isoplan's band above the prompt has for multiplayer sessions (isoplan-app#530): a row for each
// invitation waiting for this session's person ("Sam wants your view: Refund button"), and one while this
// session is multiplayer ("Multiplayer with Sam"). Its menu is driven as the handovers' is (band.ts): the arrows,
// Enter and Escape, which Claude Code hears while the agent works too, so End it works then. 0 twice at the empty
// prompt opens it, or the handovers' while one waits, which leads here. It is drawn as the settings menu is, by
// register.ts, from what `multiplayerDrawn` gives. What can't be undone, ending one or declining, asks once more.
//
// Accepting opens a session of its own, in a new terminal or run from the floor; this one isn't touched. The office
// answers an accept with its next lists alone: the invitation is gone from them, or there with why it didn't open,
// which its person is told. Until then its row says Joining…, a minute at most, after which they are told that they
// can try again. Remind me later hides an invitation in this session until then: the runner tells every session of
// all that wait.

import { BACK_LABEL, CLOSE_LABEL, OPEN_SUMMARY_LABEL, REMIND_LATER_LABEL, type RemindLaterChoice } from "./band.js";
import type { MultiplayerInvitationsLine } from "../multiplayer/lines.js";
import type { Host } from "./host.js";
import { endOne } from "./multiplayer-command.js";
import { goingOn, toldOfEnd } from "./multiplayer-ending.js";
import { readsLine } from "./multiplayer-notes.js";
import { sendRequest } from "./multiplayer-send.js";
import { key, unanswered, type Known } from "./multiplayer-state.js";
import type { SettingsDrawn, SettingsItem } from "./settings-menu.js";

export const JOIN_TERMINAL_LABEL = "Join in a new terminal";
export const JOIN_FLOOR_LABEL = "Join on the floor";
export const DECLINE_LABEL = "Decline";
export const KEEP_INVITATION_LABEL = "No, keep it";
export const CONFIRM_DECLINE_LABEL = "Yes, decline";
export const END_LABEL = "End it";
export const TAKE_BACK_LABEL = "Take it back";
export const KEEP_SESSION_LABEL = "No, keep it going";
export const CONFIRM_END_LABEL = "Yes, end it";
export const HANDOVERS_LABEL = "Handovers";

type Invitation = MultiplayerInvitationsLine["waiting"][number] & { server: string };
type Thing = { invitation: Invitation } | { session: Known };

/** What the band needs of register.ts, which draws it. */
export interface BandHost {
  redraw(): void;
  /** Opens a page in the browser. */
  openPage(url: string): void;
  /** The remind-me-later choices of config.json. */
  later(): RemindLaterChoice[];
  /** Opens the handovers' menu, when there is anything in it. */
  handovers: (() => void) | null;
}

/** A row of the band: its words, its summary's page, and its button where a click reaches one. */
export interface MultiplayerRow {
  key: string;
  text: string;
  link?: string;
  button?: { label: string; press(): void };
}

const byOffice = new Map<string, Invitation[]>();
const hidden = new Map<string, { cancel(): void }>(); // the invitations hidden here until later
const pending = new Map<string, string>(); // what is on its way, by the multiplayer session's id
const joins = new Map<string, { wait: { cancel(): void } }>(); // the accepts from here whose person hasn't been told of a problem, by the same id
type View = "actions" | "decline" | "later" | "end";
let menu: { id: string; view: View; cursor: number } | null = null;
let seen: BandHost | null = null; // as the last draw or key gave it: what an answer that comes later redraws with

const idOf = (t: Thing) => ("session" in t ? t.session.id : t.invitation.id);

// Everything the menu steps through: this session's own first, whose End it may be in a hurry.
const things = (): Thing[] => [...goingOn().map((session) => ({ session })), ...[...byOffice.values()].flat().filter((i) => !hidden.has(i.id)).map((invitation) => ({ invitation }))];

/** The invitations waiting in one office, in place of those it had. */
export function invitationsCame($: Host, line: MultiplayerInvitationsLine): void {
  const before = (byOffice.get(line.server) ?? []).map((i) => i.id);
  byOffice.set(line.server, line.waiting.map((w) => ({ ...w, server: line.server })));
  for (const id of before) if (!line.waiting.some((w) => w.id === id)) joinOver(id);
  for (const { id, from, problem } of line.waiting) {
    // The office takes an accept by sending the list again with nothing wrong, so one without a problem is no answer yet.
    if (problem === undefined || !joins.has(id)) continue;
    joinOver(id);
    joins.delete(id);
    $.ui.log(notJoinedLine(from, problem));
  }
}
const JOINING_TEXT = "Joining…";
/** How long an accept with no word from the office keeps its invitation from being answered again. */
export const JOINING_AT_MOST_MS = 60 * 1000;
const PLACES = { terminal: "in a new terminal window", driven: "on the floor" } as const;
const joiningLine = (from: string, place: keyof typeof PLACES) => `Isoplan asked your office to open a session for you with ${from}'s work, ${PLACES[place]}.`;
const notJoinedLine = (from: string, problem: string) => `You haven't joined ${from} yet. ${problem}`;
const notOpenedLine = (from: string) => `No session has opened for ${from}'s work yet. To try to join again, press 0 twice at the empty prompt.`;

// The invitation's row stops saying Joining…. A problem may still come: the computer can fail to open it later.
function joinOver(id: string): void {
  joins.get(id)?.wait.cancel();
  if (pending.get(id) === JOINING_TEXT) pending.delete(id);
}
const DECLINING_TEXT = "Declining…";
const ENDING_TEXT = "Ending…";

export function bandForgotten(): void {
  byOffice.clear();
  for (const wait of hidden.values()) wait.cancel();
  hidden.clear();
  for (const { wait } of joins.values()) wait.cancel();
  joins.clear();
  pending.clear();
  menu = null;
}

const sessionText = (s: Known) => {
  if (toldOfEnd(s.id)) return `Multiplayer with ${s.other} · ${unanswered(s) ? "the invitation is taken back" : "ends"} once your office can be reached`;
  if (s.state === "live") return `Multiplayer with ${s.other}`;
  if (s.state === "starting") return `Multiplayer with ${s.other} · opening`;
  return s.state === "writing" ? `Multiplayer with ${s.other} · your agent is writing a short brief` : `Multiplayer with ${s.other} · waiting for them to join`;
};
const invitationText = (i: Invitation) => `${i.from} wants your view: ${i.title}`;

/** The band's rows for multiplayer sessions. */
export function multiplayerRows($: Host, host: BandHost): MultiplayerRow[] {
  seen = host;
  return things().map((t) => {
    const id = idOf(t);
    const doing = pending.get(id);
    const more = doing ? ` · ${doing}` : "";
    if ("session" in t) return { key: `multiplayer-${id}`, text: sessionText(t.session) + more, ...(canEnd(t.session) && { button: sessionButton($, t.session, host) }) };
    const { page } = t.invitation;
    return { key: `multiplayer-${id}`, text: invitationText(t.invitation) + more, ...(page && { link: page }) };
  });
}

// Not while an end of it is on its way, or waits until the office can be reached.
const canEnd = (s: Known) => !pending.has(s.id) && !toldOfEnd(s.id);

// As in the menu: one that can't be started again is asked about first, there.
const sessionButton = ($: Host, s: Known, host: BandHost): NonNullable<MultiplayerRow["button"]> =>
  unanswered(s) ? { label: TAKE_BACK_LABEL, press: () => void endFromBand($, s, host) } : { label: END_LABEL, press: () => ((menu = { id: s.id, view: "end", cursor: 0 }), host.redraw()) };

/** Whether there is anything the menu acts on. */
export const hasMultiplayerMenu = () => things().length > 0;
/** Whether it is open, on something that is still there: it closes with what it was on, and never moves to something else by itself. */
export const multiplayerMenuOpen = () => menu !== null && things().some((t) => idOf(t) === menu!.id);

/** The way to it from the handovers' menu, named by what is in it. */
export function multiplayerMenuLabel(): string {
  const invited = things().some((t) => "invitation" in t);
  if (!goingOn().length) return "Multiplayer invitations";
  return invited ? "Multiplayer session and invitations" : "Multiplayer session";
}

export function openMultiplayerMenu(host: BandHost): void {
  const first = things()[0];
  menu = first ? { id: idOf(first), view: "actions", cursor: 0 } : null;
  host.redraw();
}

/** Another menu took the band: this one doesn't come back once that closes. */
export function multiplayerMenuGone(): void {
  menu = null;
}

export function closeMultiplayerMenu(host: BandHost): void {
  if (!menu) return;
  menu = null;
  host.redraw();
}

// The menu as it stands: the thing it is on, and its choices.
function menuAsItStands($: Host, host: BandHost): { all: Thing[]; at: number; thing: Thing; items: SettingsItem[]; cursor: number } | null {
  const all = things();
  const at = menu ? all.findIndex((t) => idOf(t) === menu!.id) : -1;
  if (at < 0) menu = null;
  if (!menu) return null;
  const thing = all[at]!;
  const items = "session" in thing ? sessionItems($, thing.session, host) : invitationItems($, thing.invitation, host);
  return { all, at, thing, items, cursor: Math.min(menu.cursor, items.length - 1) };
}

// Each choice closes the menu, but for those that open choices of their own.
const picks = (host: BandHost, label: string, what: () => void): SettingsItem => ({ label, pick: () => ((menu = null), what(), host.redraw()) });
const goes = (host: BandHost, label: string, view: View): SettingsItem => ({ label, pick: () => (menu && (menu = { ...menu, view, cursor: 0 }), host.redraw()) });
const lastItems = (host: BandHost) => [...(host.handovers ? [picks(host, HANDOVERS_LABEL, host.handovers)] : []), picks(host, CLOSE_LABEL, () => {})];

// An invitation nobody has answered is taken back at once: nothing is lost with it.
function sessionItems($: Host, s: Known, host: BandHost): SettingsItem[] {
  const end = () => void endFromBand($, s, host);
  if (menu!.view === "end" && canEnd(s)) return [goes(host, KEEP_SESSION_LABEL, "actions"), picks(host, CONFIRM_END_LABEL, end)];
  return [...(!canEnd(s) ? [] : [unanswered(s) ? picks(host, TAKE_BACK_LABEL, end) : goes(host, END_LABEL, "end")]), ...lastItems(host)];
}

function invitationItems($: Host, i: Invitation, host: BandHost): SettingsItem[] {
  if (menu!.view === "decline") return [goes(host, KEEP_INVITATION_LABEL, "actions"), picks(host, CONFIRM_DECLINE_LABEL, () => void decline($, i, host))];
  if (menu!.view === "later") return [...host.later().map((choice) => picks(host, choice.label, () => void hideInvitation($, i, choice, host))), goes(host, BACK_LABEL, "actions")];
  const { page } = i;
  return [
    ...(pending.has(i.id) ? [] : [picks(host, JOIN_TERMINAL_LABEL, () => void join($, i, "terminal", host)), picks(host, JOIN_FLOOR_LABEL, () => void join($, i, "driven", host))]),
    ...(page ? [picks(host, OPEN_SUMMARY_LABEL, () => host.openPage(page))] : []),
    ...(host.later().length ? [goes(host, REMIND_LATER_LABEL, "later")] : []),
    ...(pending.has(i.id) ? [] : [goes(host, DECLINE_LABEL, "decline")]),
    ...lastItems(host),
  ];
}

/** The menu for the band to draw; null while it is closed. */
export function multiplayerDrawn($: Host, host: BandHost): SettingsDrawn | null {
  const open = menuAsItStands($, host);
  if (!open) return null;
  const { all, at, thing, items, cursor } = open;
  const stepping = all.length > 1;
  const actions = menu!.view === "actions";
  const count = stepping ? `   ${at + 1}/${all.length}` : "";
  const keys = `${stepping && actions ? "←/→ next · " : ""}↑/↓ choose · Enter select · Esc close`;
  const drawn = { typing: null, said: null, link: null, items, cursor, keys };
  if ("session" in thing) {
    const s = thing.session;
    if (menu!.view === "end" && canEnd(s)) return { ...drawn, title: `End the multiplayer session with ${s.other}?`, detail: ["It ends for both of you, and can't be started again: it takes a new invitation."] };
    return { ...drawn, title: sessionText(s) + count, detail: s.state === "live" && !toldOfEnd(s.id) ? [readsLine(s)] : [] };
  }
  const i = thing.invitation;
  const title = menu!.view === "decline" ? `Decline ${i.from}'s invitation?` : menu!.view === "later" ? `Remind you of ${i.from}'s invitation in:` : invitationText(i);
  // `view` is the inviter's own words, so they are quoted.
  const detail = actions ? [i.summary, ...(i.view ? [`${i.from} asks: "${i.view}"`] : []), ...(i.problem ? [i.problem] : []), `It opens in a new session in ${i.repo}; this one stays as it is.`] : [];
  return { ...drawn, title: title + (actions ? count : ""), detail };
}

/** A key at the prompt while the menu is open: whether the menu took it. */
export function multiplayerKey($: Host, pressed: string, host: BandHost): boolean {
  const open = menuAsItStands($, host);
  if (!open || !menu) return false;
  const { all, at, items, cursor } = open;
  const n = items.length;
  if (pressed === "up" || pressed === "down") menu.cursor = (cursor + (pressed === "up" ? n - 1 : 1)) % n;
  else if (pressed === "left" || pressed === "right") {
    if (menu.view !== "actions") menu = { ...menu, view: "actions", cursor: 0 };
    else menu = { id: idOf(all[(at + (pressed === "left" ? all.length - 1 : 1)) % all.length]!), view: "actions", cursor: 0 };
  } else if (pressed === "return") items[cursor]!.pick();
  else if (pressed === "escape") menu = null;
  else return false;
  host.redraw();
  return true;
}

function hideInvitation($: Host, i: Invitation, choice: RemindLaterChoice, host: BandHost): void {
  void $.clock.now().then((at) => {
    hidden.get(i.id)?.cancel();
    hidden.set(i.id, $.clock.after(choice.until(at) - at, () => (hidden.delete(i.id), (seen ?? host).redraw())));
    host.redraw();
  });
}

const answerRequest = async ($: Host, i: Invitation, answer: { answer: "decline" } | { answer: "accept"; place: "terminal" | "driven" }) =>
  key() ? await sendRequest($, { do: "answer-invitation", server: i.server, personKey: key(), multiplayer: i.id, ...answer }) : { ok: false, text: "Isoplan is still connecting this session. Try again in a few seconds." };

async function decline($: Host, i: Invitation, host: BandHost): Promise<void> {
  if (pending.has(i.id)) return;
  pending.set(i.id, DECLINING_TEXT);
  host.redraw();
  const sent = await answerRequest($, i, { answer: "decline" });
  pending.delete(i.id);
  if (sent.ok) byOffice.set(i.server, (byOffice.get(i.server) ?? []).filter((w) => w.id !== i.id));
  $.ui.log(sent.text || `${i.from}'s invitation is declined.`);
  host.redraw();
}

async function join($: Host, i: Invitation, place: "terminal" | "driven", host: BandHost): Promise<void> {
  if (pending.has(i.id)) return;
  joinOver(i.id);
  pending.set(i.id, JOINING_TEXT);
  const mine = { wait: $.clock.after(JOINING_AT_MOST_MS, () => noWordYet($, i, host)) };
  joins.set(i.id, mine);
  host.redraw();
  const sent = await answerRequest($, i, { answer: "accept", place });
  // The office's list may say what came of it before the script has ended.
  if (joins.get(i.id) !== mine) return;
  if (!sent.ok) {
    joinOver(i.id);
    joins.delete(i.id);
  }
  $.ui.log(sent.ok ? joiningLine(i.from, place) : sent.text);
  host.redraw();
}

// The invitation still waits as it did: a list without it, or with why it didn't open, ends the wait for this (joinOver).
function noWordYet($: Host, i: Invitation, host: BandHost): void {
  joinOver(i.id);
  $.ui.log(notOpenedLine(i.from));
  (seen ?? host).redraw();
}

async function endFromBand($: Host, s: Known, host: BandHost): Promise<void> {
  if (pending.has(s.id)) return;
  pending.set(s.id, ENDING_TEXT);
  host.redraw();
  const text = await endOne($, s);
  pending.delete(s.id);
  $.ui.log(text);
  host.redraw();
}
