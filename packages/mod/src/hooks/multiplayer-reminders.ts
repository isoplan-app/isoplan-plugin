// Every message a colleague sends gets an outcome, unless the multiplayer session ends first (isoplan-app#530).
// When the owner's agent ends its turn with one it was shown and gave none, it is reminded, at most twice; after
// that this passes the message on to the owner itself. A reminder counts once it went in, and never follows
// straight on another's turn, so an agent that won't answer isn't run in a loop, nor on a turn that ended in an
// error, which may pass. An agent whose person stopped its turn, or that refused, is left alone until a turn its
// person started or spoke in has ended without being stopped or refused: with an answer, or in an error.
//
// An outcome that waits on this computer while the office can't be reached counts only once the office took it,
// which the runner says: meanwhile nobody is reminded. Once the office is back and still has the message without
// one, or refused the one that waited, that message is due again after the usual wait, in which one still on its
// way arrives. When the link drops before that, one that wasn't refused may not have gone, so it waits as before.

import type { Host } from "./host.js";
import { NOT_ANSWERED_WORDS, passedOnText, reminderText } from "./multiplayer-notes.js";
import { outcomeOnItsWay, pointSettled } from "./multiplayer-points.js";
import { sendRequest } from "./multiplayer-send.js";
import { factOf, points, type AgentNotes, type KnownPoint } from "./multiplayer-state.js";

/** How often the agent is reminded of one message. */
export const REMIND_AT_MOST = 2;
/** The wait before a reminder that would follow on another's turn, and before passing a message on is tried again. */
export const AGAIN_AFTER_MS = 60 * 1000;
const PASS_ON_AT_MOST = 5;

let leftAlone = false; // a turn was stopped or refused, and none of its person's has ended otherwise since
let reminding = false; // the turn that runs, or ended last, had a reminder in it
let held = false; // a reminder is a note that hasn't gone in
let again: { cancel(): void } | null = null;
let heldCheck: { cancel(): void } | null = null; // the messages that are due again are reminded of then
let passing = false;

/** The main loop's turn ended, with `reason`; `persons`: its person started it, or spoke in it. */
export function remindersTurnEnded($: Host, reason: string | undefined, persons: boolean, notes: AgentNotes): void {
  const after = reminding;
  reminding = false;
  const failed = reason === "error";
  if (reason !== undefined && reason !== "answer" && !failed) {
    leftAlone = true;
    return;
  }
  if (leftAlone && !persons) return;
  leftAlone = false;
  if (failed) remindAgainLater($, notes);
  else remindNow($, after, notes);
}

/** The outcome of message `id` that waited here was refused, or the office still has the message without one: it is due once the wait is over, unless it is given another by then. */
export function heldOutcomeDue($: Host, notes: AgentNotes, id: string, why: NonNullable<KnownPoint["due"]>): void {
  const known = points.get(id);
  if (!known?.onItsWay) return;
  if (known.due) {
    if (why === "refused") known.due = why;
    return;
  }
  known.due = why;
  heldCheck?.cancel();
  heldCheck = $.clock.after(AGAIN_AFTER_MS, () => {
    heldCheck = null;
    const due = [...points.values()].filter((k) => k.due);
    for (const each of due) {
      delete each.due;
      delete each.onItsWay;
    }
    if (due.length && !leftAlone) remindNow($, false, notes);
  });
}

/** The link to the office at `server` dropped: an outcome may still wait here for a message it sent again, which it does on every connection. */
export function linkDropped(server: string): void {
  for (const known of points.values()) if (known.server === server && known.due === "sent-again") delete known.due;
}

/** A reminder went in, for these messages. */
export function reminderShown(ids: readonly string[]): void {
  held = false;
  reminding = true;
  for (const id of ids) {
    const known = points.get(id);
    if (known) known.reminded++;
  }
}

export function remindersForgotten(): void {
  leftAlone = reminding = held = passing = false;
  again?.cancel();
  heldCheck?.cancel();
  again = heldCheck = null;
}

/** A reminder's note was taken back before it went in. */
export function reminderDropped(): void {
  held = false;
}

// The messages of the owner's session the agent was shown as they stand and gave no outcome.
const unanswered = () => [...points.values()].filter((k) => k.point.state === "sent" && !k.settled && !k.onItsWay && k.shown === k.point.revision && factOf(k.point.multiplayer)?.state === "live");

function remindNow($: Host, after: boolean, notes: AgentNotes): void {
  // Another note is about to start a turn, whose end comes back here.
  if (!notes.idle() || held) return;
  const open = unanswered();
  const enough = open.filter((k) => k.reminded >= REMIND_AT_MOST);
  if (enough.length) void passOnUnanswered($, enough, notes);
  const toRemind = open.filter((k) => k.reminded < REMIND_AT_MOST);
  if (!toRemind.length) return;
  if (after) return remindAgainLater($, notes);
  held = true;
  notes.add({ text: reminderText(toRemind.map((k) => k.point)), multiplayer: { note: "reminder", points: toRemind.map((k) => k.point.id) } });
}

function remindAgainLater($: Host, notes: AgentNotes): void {
  again?.cancel();
  again = $.clock.after(AGAIN_AFTER_MS, () => {
    again = null;
    if (!leftAlone) remindNow($, false, notes);
  });
}

// The outcome for the agent: the message goes to its person, who chooses, or answers.
async function passOnUnanswered($: Host, open: KnownPoint[], notes: AgentNotes): Promise<void> {
  if (passing) return;
  passing = true;
  let failed = false;
  for (const known of open.filter((k) => k.passedOn < PASS_ON_AT_MOST)) {
    known.passedOn++;
    const { id, kind, revision } = known.point;
    const sent = await sendRequest($, { do: "give-outcome", server: known.server, key: `isoplan-not-answered-${id}-${revision}`, point: id, outcome: kind === "question" ? "asking-owner" : "owner-chooses", words: NOT_ANSWERED_WORDS });
    if (points.get(id) !== known || known.settled) continue;
    if (sent.ok) {
      if (sent.held) outcomeOnItsWay(id, notes);
      else pointSettled(id, notes);
      notes.add({ text: passedOnText(known.point, sent.held), noWake: true, multiplayer: { note: "passed-on", multiplayer: known.point.multiplayer } });
    } else if (sent.settled) pointSettled(id, notes);
    else if (known.passedOn < PASS_ON_AT_MOST) failed = true;
  }
  passing = false;
  if (failed) remindAgainLater($, notes);
}
