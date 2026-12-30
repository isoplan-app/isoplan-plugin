// Who started the agent's running turn (isoplan-app#530): its person, or Isoplan and other programs. The
// colleague's agent sends only what its person made or agreed to, so it can't in a turn nobody asked for;
// and once its person stopped a turn, nothing of a multiplayer session starts another until a turn of theirs
// has ended without being stopped, in an error too: what they stopped doesn't go on before they have said what
// they want. What they did themselves on the floor says that: the brief they asked for, and what they chose on a
// colleague's message, may start one. Claude Code refuses it where they stopped the turn with Escape, and then it
// waits for their next prompt too.
//
// A turn's own text tells: a note this module submits begins as Isoplan's do (multiplayer/isoplans-own.ts),
// inside Claude Code's frame for a plugin's prompt, and so does one the runner starts in a session run from
// the floor. A prompt of another source (a finished background task, another session) is known from
// prompt.submit's origin, which never hears this module's own prompts.

import { isIsoplansOwn } from "../multiplayer/isoplans-own.js";
import type { PromptOrigin } from "./host.js";

let persons = false; // the running turn is its person's, or they spoke or answered in it
let saidNo = false; // they were asked in it whether to send something, and chose to leave it
let started = false; // a turn has started in this process, under this session id
let stopped = false; // a turn was stopped, and none of its person's has ended in any other way since
const others = new Set<string>(); // prompts nobody typed, until the turn each starts

/** A prompt this machine's Isoplan wrote: a note, or the first message of a colleague's session. */
const isIsoplans = (text: string) => isIsoplansOwn(text) || /Isoplan's notes for the agent are in /.test(text) || /^\s*The \S+ plugin sent a message:/.test(text);

/** Whether a prompt or a command came from the session's person: typed, or sent from the floor or a remote client. */
export const isPersons = (origin: PromptOrigin | undefined): boolean =>
  origin?.kind === "composer" || origin?.kind === "bridge" || origin?.kind === "sdk" || (origin?.kind === "plugin" && origin.name === "isoplan" && origin.asUser === true);

/** A prompt came. One typed while a turn runs counts for that turn: its person is there, speaking in it. */
export function promptCame(e: { text: string; origin?: PromptOrigin; turnId?: string }): void {
  if (!isPersons(e.origin) || isIsoplans(e.text)) {
    if (e.text) others.add(e.text);
  } else if (e.turnId !== undefined) personSpoke(true);
}

/** The main loop's turn started, with the text it starts from: none for one that goes on by itself. */
export function turnStarted(text: string | undefined): void {
  started = true;
  persons = !!text && !isIsoplans(text) && !others.delete(text);
  saidNo = false;
}

/** The agent's question was answered: its person is in this turn. `sends`: not only to leave something unsent. */
export function personSpoke(sends: boolean): void {
  persons = true;
  saidNo = !sends;
}

/** The main loop's turn ended, with Claude Code's `reason`. */
export function turnEnded(reason: string | undefined): void {
  if (reason === "aborted") stopped = true;
  else if (persons) stopped = false;
  persons = saidNo = false;
}

/** The agent was stopped: a note about a multiplayer session that isn't its person's own doing waits, for their next prompt. */
export const agentStopped = (): boolean => stopped;

/** The process goes on under a new session id: what was stopped was the last one's. */
export function turnsForgotten(): void {
  started = stopped = false;
}

/** Whether a turn has started here: before that, a conversation with one in it was opened again. */
export const hadTurnHere = (): boolean => started;

export const isPersonsTurn = (): boolean => persons;
/** The last thing its person said in this turn is to leave something unsent. */
export const choseNotToSend = (): boolean => saidNo;
