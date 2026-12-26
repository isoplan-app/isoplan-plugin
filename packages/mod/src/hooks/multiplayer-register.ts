// Multiplayer sessions inside a session's own Claude Code (isoplan-app#530): what register.ts hands the
// runner's multiplayer lines, the session's turns, prompts and tool results to, which passes each to the file
// that has it. The owner's agent is told of a colleague's messages and gives each an outcome
// (multiplayer-points.ts, -reminders.ts, -tools.ts); the colleague's agent hears the conversation
// (multiplayer-heard.ts), tells its person what became of their messages, and is refused the usual ways to
// change the code (multiplayer-read-only.ts). The office holds the record: this module keeps no more than the
// session's agent and its person still have to be told.

import type { MultiplayerFact } from "@isoplan/protocol";
import type { DataLayerLine, HeldEndedLine } from "../lines.js";
import type { MultiplayerLine, MultiplayerStateLine, MultiplayerTellLine } from "../multiplayer/lines.js";
import type { Host, PromptSubmitInput, PromptSubmitResult, ToolCallResult, TurnCompleteInput } from "./host.js";
import { bandForgotten, invitationsCame } from "./multiplayer-band.js";
import { hasEarlierTurn } from "./multiplayer-copied.js";
import { endingsForgotten, goingOn, heldEndRefused, isEndedHere, sayEnded, toldOfEnd, whenEndAsked } from "./multiplayer-ending.js";
import { heardCame, heardForgotten, heardOver, heardPutBack, heardTaken, takeHeard } from "./multiplayer-heard.js";
import { heldInvitation, invitedForgotten, invitedStateCame } from "./multiplayer-invited.js";
import { withCleanNames } from "./multiplayer-names.js";
import { alreadyLine, briefAskText, endedNoteText, endsOnceReachedLine, invitationLeftBehindLine, joinedLine, leftBehindLine, ownerAwayLine, ownerAwayText, ownerBackText, suggestionLine, tellText } from "./multiplayer-notes.js";
import { earlyPoints, heldOutcomeTaken, pointCame, pointSettled, pointsForgotten, pointShown, pointsOver } from "./multiplayer-points.js";
import { BRIEF_PROMPT, promptFile } from "./multiplayer-prompts.js";
import { heldOutcomeDue, reminderDropped, remindersForgotten, reminderShown, remindersTurnEnded } from "./multiplayer-reminders.js";
import { factOf, factsCame, isColleagues, looksAtWorkOf, officesThatCan, open, points, stateForgotten, type AgentNotes, type NoteAbout } from "./multiplayer-state.js";
import { addMultiplayerTool, heldInvitationRefused, toolsForgotten } from "./multiplayer-tools.js";
import { choseToLeaveIt } from "./multiplayer-tell-choice.js";
import { hadTurnHere, isPersonsTurn, personSpoke, promptCame, turnEnded, turnsForgotten } from "./multiplayer-turns.js";

const TYPES = new Set<string>(["multiplayer-colleague-session", "multiplayer-state", "multiplayer-point", "multiplayer-heard", "multiplayer-tell", "multiplayer-invitations", "multiplayer-outcome-taken"] satisfies MultiplayerLine["type"][]);
export const isMultiplayerLine = (line: DataLayerLine): line is MultiplayerLine => TYPES.has(line.type);

const briefsAsked = new Set<string>(); // the briefs asked for, by id and when each was asked
const endsSaid = new Set<string>();
const suggested = new Set<string>(); // the suggestions printed
const tells = new Set<string>(); // the findings told, by id
const toldAway = new Set<string>(); // the multiplayer sessions whose owner the agent last heard is away, or may have
let generation = 0; // which session id this is for: a line still being taken in for the last one is dropped
let taking: Promise<void> = Promise.resolve(); // the lines, one after another, since one may wait for a prompt file
let agents: AgentNotes | null = null; // the agent's notes, for what changes them with no line of the runner's

// What the quiet check found is told with the conversation it is about, none of which goes on from here.
whenEndAsked((id) => agents?.drop((about) => about.note === "tell" && about.multiplayer === id));

/** A line of the runner's about multiplayer sessions. `redraw`: the band shows what changed. */
export function multiplayerLine($: Host, came: MultiplayerLine, notes: AgentNotes, redraw: () => void): void {
  const line = withCleanNames(came);
  agents = notes;
  // At once, whatever is still being taken in: from here on this session is read-only.
  if (line.type === "multiplayer-colleague-session") {
    isColleagues(line.owner);
    return void addMultiplayerTool($, "multiplayer_send_point");
  }
  if (line.type === "multiplayer-state") {
    const colleague = line.sessions.find((s) => s.role === "colleague");
    if (colleague) isColleagues(colleague.other);
  }
  const mine = generation;
  taking = taking
    .then(async () => {
      if (mine !== generation) return;
      if (line.type === "multiplayer-state") await stateCame($, line, notes, () => mine === generation);
      else if (line.type === "multiplayer-point") {
        await pointCame($, line, notes);
        // The same message again, for one with a new state is known anew.
        if (points.get(line.point.id)?.onItsWay) heldOutcomeDue($, notes, line.point.id, "sent-again");
      }
      else if (line.type === "multiplayer-heard") heardCame($, line);
      else if (line.type === "multiplayer-tell") tellCame(line, notes);
      else if (line.type === "multiplayer-outcome-taken") heldOutcomeTaken(line.point, line.text, notes);
      else if (line.type === "multiplayer-invitations") invitationsCame($, line);
      redraw();
    })
    .catch(() => $.ui.log(`isoplan: a ${line.type} line couldn't be taken in`, { to: "debug" }));
}

/**
 * The office refused what the runner held of a multiplayer session: the agent, or its person, is told in the
 * line's own words beside this. In turn with the other lines, so after an outcome taken before it.
 */
export function multiplayerHeldRefused($: Host, line: HeldEndedLine, notes: AgentNotes, redraw: () => void): void {
  const mine = generation;
  taking = taking
    .then(async () => {
      if (mine !== generation) return;
      const { what, point, key, multiplayer, settled } = line;
      if (what === "outcome" && point !== undefined) {
        if (settled) pointSettled(point, notes);
        else heldOutcomeDue($, notes, point, "refused");
      } else if (what === "invitation" && key !== undefined) heldInvitationRefused(key);
      else if (multiplayer !== undefined) {
        heldEndRefused(multiplayer);
        redraw();
        await earlyPoints($, notes);
      }
    })
    .catch(() => $.ui.log("isoplan: what the office refused couldn't be taken in", { to: "debug" }));
}

async function stateCame($: Host, line: MultiplayerStateLine, notes: AgentNotes, current: () => boolean): Promise<void> {
  const first = !officesThatCan().includes(line.server);
  const before = factsCame(line.server, line.sessions);
  invitedStateCame($);
  // Now rather than with the note that asks for them (multiplayer-tools.ts).
  if (first && looksAtWorkOf() === null) for (const tool of ["multiplayer_write_brief", "multiplayer_give_outcome"] as const) void addMultiplayerTool($, tool);
  for (const fact of line.sessions) {
    if (fact.state !== "writing") notes.drop((about) => about.note === "brief" && about.multiplayer === fact.id);
    if (fact.state === "ended") {
      // Invited and over before this session heard of it: its end is all there is to say of it.
      if (fact.role === "owner" && !before.has(fact.id)) invitedForgotten();
      multiplayerEnded($, fact, notes);
    } else if (fact.role === "owner") await ownersState($, fact, before.get(fact.id), first, notes, current);
    else if (fact.state === "live") await colleaguesState($, fact, before.get(fact.id), notes, current);
    if (!current()) return;
  }
  // One the office no longer tells of is over for this session, such as an invitation taken back.
  for (const id of before.keys()) if (!factOf(id)) over(id, notes);
  const { suggestion } = line;
  if (suggestion && !open().length && looksAtWorkOf() === null && !suggested.has(suggestion.person + suggestion.text)) {
    suggested.add(suggestion.person + suggestion.text);
    $.ui.log(suggestionLine(suggestion));
  }
  await earlyPoints($, notes);
}

async function ownersState($: Host, fact: MultiplayerFact, before: MultiplayerFact | undefined, first: boolean, notes: AgentNotes, current: () => boolean): Promise<void> {
  if (fact.state === "writing") {
    const asked = `${fact.id} ${fact.briefAsked ?? ""}`;
    if (briefsAsked.has(asked)) return;
    briefsAsked.add(asked);
    // Both before the note: it asks for a call of the tool.
    const [template] = await Promise.all([promptFile($, BRIEF_PROMPT), addMultiplayerTool($, "multiplayer_write_brief")]);
    if (!current() || factOf(fact.id)?.state !== "writing") return;
    notes.drop((about) => about.note === "brief" && about.multiplayer === fact.id);
    notes.add({ text: briefAskText(template, fact), fromItsPerson: true, multiplayer: { note: "brief", multiplayer: fact.id } });
  } else if (fact.state === "live" && before?.state !== "live") {
    // Before any message of theirs, so the note that asks for an outcome finds the tool there.
    await addMultiplayerTool($, "multiplayer_give_outcome");
    if (current() && !toldOfEnd(fact.id)) $.ui.log(first && !before ? alreadyLine(fact.other) : joinedLine(fact.other));
  }
}

// The first a colleague's session hears of it live says whether the owner's session is there; later changes are for
// whoever asks (/isoplan:multiplayer), but that they are back for an agent that was told they are away. One whose
// session was opened again may have been told so before.
async function colleaguesState($: Host, fact: MultiplayerFact, before: MultiplayerFact | undefined, notes: AgentNotes, current: () => boolean): Promise<void> {
  void addMultiplayerTool($, "multiplayer_send_point");
  if (!before && (await hasEarlierTurn($, !hadTurnHere()))) toldAway.add(fact.id);
  if (!current() || toldOfEnd(fact.id)) return;
  notes.drop((about) => (about.note === "back" || (about.note === "away" && !fact.otherAway)) && about.multiplayer === fact.id);
  if (!fact.otherAway) return ownerBack(fact, notes);
  if (before?.state === "live") return;
  $.ui.log(ownerAwayLine(fact.other));
  notes.add({ text: ownerAwayText(fact.other), noWake: true, multiplayer: { note: "away", multiplayer: fact.id } });
}

function ownerBack(fact: MultiplayerFact, notes: AgentNotes): void {
  if (toldAway.has(fact.id)) notes.add({ text: ownerBackText(fact.other), noWake: true, multiplayer: { note: "back", multiplayer: fact.id } });
}

// It ended: its person is told once, and the agent beside whatever it reads next. The colleague's session hears of it
// again on every connection, without `news`, so it stays read-only.
function multiplayerEnded($: Host, fact: MultiplayerFact, notes: AgentNotes): void {
  over(fact.id, notes);
  if (!fact.news || endsSaid.has(fact.id)) return;
  endsSaid.add(fact.id);
  sayEnded($, fact);
  notes.add({ text: endedNoteText(fact), noWake: true, multiplayer: { note: "ended", multiplayer: fact.id } });
}

function over(id: string, notes: AgentNotes): void {
  pointsOver(id, notes);
  notes.drop((about) => (about.note === "brief" || about.note === "tell" || about.note === "away" || about.note === "back") && about.multiplayer === id);
  if (isEndedHere(id)) heardOver(id);
}

// A finding of the quiet check starts a turn, with what waits of the conversation it is about: a prompt
// this module submits itself is one its own prompt.submit hook never hears.
function tellCame(line: MultiplayerTellLine, notes: AgentNotes): void {
  if (tells.has(line.id) || isEndedHere(line.multiplayer)) return;
  tells.add(line.id);
  const fact = factOf(line.multiplayer);
  if (!fact || fact.state !== "live") return;
  const heard = takeHeard();
  notes.add({ text: [heard?.text, tellText(line.text, fact.other)].filter(Boolean).join("\n\n"), multiplayer: { note: "tell", multiplayer: line.multiplayer, heard } });
}

/** A note went in, on a tool result, beside a prompt or as a turn. */
export function multiplayerNoteShown($: Host, about: NoteAbout): void {
  if (about.note === "point") pointShown($, about.point, about.revision);
  else if (about.note === "heard-before") for (const p of about.points) pointShown($, p.point, p.revision);
  else if (about.note === "reminder") reminderShown(about.points);
  else if (about.note === "tell" && about.heard) heardTaken($, about.heard);
  else if (about.note === "back") toldAway.delete(about.multiplayer);
  else if (about.note === "away") {
    toldAway.add(about.multiplayer);
    // They may have come back while it went in.
    const fact = factOf(about.multiplayer);
    if (agents && fact?.state === "live" && !fact.otherAway) ownerBack(fact, agents);
  }
}

/** A note was taken back before it went in. */
export function multiplayerNoteDropped(about: NoteAbout): void {
  if (about.note === "reminder") reminderDropped();
  else if (about.note === "tell" && about.heard) heardPutBack(about.heard);
}

/** The main loop's turn ended. */
export function multiplayerTurnEnded($: Host, e: TurnCompleteInput, notes: AgentNotes): void {
  const persons = isPersonsTurn();
  turnEnded(e.reason);
  remindersTurnEnded($, e.reason, persons, notes);
}

/** A prompt goes in: the conversation, and the notes that start no turn, go beside it. A command may never reach the agent, so nothing goes beside one. */
export async function multiplayerPrompt($: Host, e: PromptSubmitInput, next: (e: PromptSubmitInput) => Promise<PromptSubmitResult>, notes: AgentNotes): Promise<PromptSubmitResult> {
  promptCame(e);
  if (e.command !== undefined) return next(e);
  const { texts, wentIn, putBack } = besidePrompt($, notes);
  if (!texts.length) return next(e);
  let r: PromptSubmitResult;
  try {
    r = await next({ ...e, context: [...(e.context ?? []), ...texts] });
  } catch (err) {
    putBack();
    throw err;
  }
  if (typeof r.drop === "string") putBack();
  else wentIn();
  return r;
}

/**
 * The person's message from the floor is about to go in, as a prompt this module submits itself, which its own
 * prompt.submit hook never hears. So what goes beside a prompt is put in the conversation first, as a note of
 * its own that starts no turn: the agent reads it with that message. One that can't go in, as in a Claude Code
 * without $.session.append, waits for the next tool result.
 */
export async function multiplayerOwnPrompt($: Host, notes: AgentNotes): Promise<void> {
  const { texts, wentIn, putBack } = besidePrompt($, notes);
  if (!texts.length) return;
  try {
    const r = await $.session.append!({ message: { type: "user", content: [{ type: "text", text: texts.join("\n\n") }] } }); // throws when the host has none
    if (typeof r.deny === "string") putBack();
    else wentIn();
  } catch {
    putBack();
  }
}

// Takes what goes in beside a prompt, the notes and then the conversation: for `wentIn` once it did, else `putBack`.
function besidePrompt($: Host, notes: AgentNotes): { texts: string[]; wentIn(): void; putBack(): void } {
  const heard = takeHeard();
  const quiet = notes.takeQuiet();
  return {
    texts: [...quiet.texts, ...(heard ? [heard.text] : [])],
    wentIn: () => {
      if (heard) heardTaken($, heard);
      quiet.shown();
    },
    putBack: () => {
      if (heard) heardPutBack(heard);
      quiet.putBack();
    },
  };
}

/** The conversation for the main loop's tool result that is about to go to the agent. */
export function heardForResult($: Host): string[] {
  const heard = takeHeard();
  if (!heard) return [];
  heardTaken($, heard);
  return [heard.text];
}

/** The agent's question dialog was answered by its person: not dismissed, nor timed out with no answer. Choosing to leave it lets nothing be sent. */
export function questionAnswered(r: ToolCallResult): void {
  const answers = (r.result as { answers?: unknown } | undefined)?.answers;
  if (!r.deny && !r.isError && answers && typeof answers === "object" && Object.keys(answers).length) personSpoke(!choseToLeaveIt(answers, looksAtWorkOf()));
}

/** The process goes on under a new session id; the multiplayer session stays with the old one. */
export function multiplayerForgotten($: Host): void {
  const left = goingOn().find((s) => s.state === "live" || s.role === "owner");
  const waits = heldInvitation();
  if (left) $.ui.log(toldOfEnd(left.id) ? endsOnceReachedLine(left) : leftBehindLine(left));
  else if (waits !== null) $.ui.log(invitationLeftBehindLine(waits));
  generation++;
  briefsAsked.clear();
  endsSaid.clear();
  suggested.clear();
  tells.clear();
  toldAway.clear();
  stateForgotten();
  pointsForgotten();
  heardForgotten();
  endingsForgotten();
  remindersForgotten();
  invitedForgotten();
  toolsForgotten();
  turnsForgotten();
  bandForgotten();
}
