// What this session's hooks module knows of its multiplayer sessions (isoplan-app#530): the facts each
// office last sent (`multiplayer-state`), whether this session is a colleague's, the key that proves a
// request is its person's own, and what the module last knew of each message of the four kinds. The other
// multiplayer-*.ts files read and change it here, so none of them needs another's.

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import type { HeardBlock } from "./multiplayer-heard.js";

/** A multiplayer session, with the office it is in. */
export type Known = MultiplayerFact & { server: string };

/** A message of the four kinds as the office last sent it, and what this module has done about it. */
export interface KnownPoint {
  point: MultiplayerPoint;
  server: string;
  /** The revision a note holds for the agent, and the one it was last shown. */
  held?: number;
  shown?: number;
  /** The agent owes it no outcome any more: it gave one the office took, this module passed the message on, or the multiplayer session ended. No reminder, whatever the office last sent. */
  settled?: true;
  /** An outcome of it waits on this computer until the office can be reached: no reminder meanwhile. */
  onItsWay?: true;
  /** That outcome was refused, or the office is back and sent the message again, still without one: it is owed one again once the wait is over (multiplayer-reminders.ts). */
  due?: "refused" | "sent-again";
  /** Its line for the person was printed. */
  told?: true;
  /** How many reminders of it went in, and how often this module tried to pass it to the owner itself. */
  reminded: number;
  passedOn: number;
}

/** What a note about a multiplayer session is about, for what follows once the agent was shown it, and for taking it back. */
export type NoteAbout =
  | { note: "brief"; multiplayer: string }
  | { note: "point"; multiplayer: string; point: string; revision: number; server: string }
  | { note: "heard-before"; multiplayer: string; points: { point: string; revision: number }[] }
  | { note: "reminder"; points: string[] }
  | { note: "passed-on"; multiplayer: string }
  | { note: "tell"; multiplayer: string; heard: HeardBlock | null }
  | { note: "away"; multiplayer: string }
  | { note: "back"; multiplayer: string }
  | { note: "ended"; multiplayer: string };

/**
 * A note for the session's agent: `noWake` waits for its next tool result or prompt and starts no turn, as
 * every one does once its person stopped a turn (multiplayer-turns.ts), but `fromItsPerson`: what they did
 * themselves on the floor since.
 */
export interface AgentNote {
  text: string;
  noWake?: true;
  fromItsPerson?: true;
  multiplayer: NoteAbout;
}

/** How a note reaches the agent, and is taken back before it did: register.ts holds the notes. */
export interface AgentNotes {
  add(note: AgentNote): void;
  drop(gone: (about: NoteAbout) => boolean): void;
  /** The agent has ended its turn, and nothing waits to start its next. */
  idle(): boolean;
  /** Takes the notes that start no turn now, and all of them once its person stopped a turn, to go in beside a prompt; `putBack` when it didn't go in. */
  takeQuiet(): { texts: string[]; shown(): void; putBack(): void };
}

const byOffice = new Map<string, MultiplayerFact[]>();
export const points = new Map<string, KnownPoint>();
let colleagueOf: string | null = null;
let leftIt = false; // this process went on from the colleague's session under another id
let personKey = "";

/** The offices that sent this session a `multiplayer-state`, so can take a request about one. */
export const officesThatCan = (): string[] => [...byOffice.keys()];

/** An office's facts, in place of what it sent before; what it had said before, by id. */
export function factsCame(server: string, facts: MultiplayerFact[]): Map<string, MultiplayerFact> {
  const before = new Map((byOffice.get(server) ?? []).map((f) => [f.id, f]));
  byOffice.set(server, facts);
  return before;
}

/** Every multiplayer session of this session's, ended ones too. */
export const known = (): Known[] => [...byOffice].flatMap(([server, facts]) => facts.map((f) => ({ ...f, server })));
export const factOf = (id: string): Known | undefined => known().find((f) => f.id === id);
/** The ones that haven't ended. */
export const open = (): Known[] => known().filter((f) => f.state !== "ended");
/** An invitation nobody has answered: taking it back ends nothing. */
export const unanswered = (s: Pick<MultiplayerFact, "state">): boolean => s.state === "writing" || s.state === "invited";
export const liveAs = (role: Known["role"]): Known | undefined => known().find((f) => f.role === role && f.state === "live");

/** This session is a colleague's, looking at `owner`'s work: for as long as this process runs. */
export function isColleagues(owner: string): void {
  colleagueOf = owner;
}
/** Whose work this session looks at, when it is a colleague's; null in any other session. */
export const looksAtWorkOf = (): string | null => colleagueOf;
/** That multiplayer session is over for this session: it ended, or stayed with the conversation before this one. */
export function looksAtItNoMore(): boolean {
  const facts = known().filter((f) => f.role === "colleague");
  return facts.length ? facts.every((f) => f.state === "ended") : leftIt;
}

/** The runner's key for what only this session's person may ask for. */
export function keyCame(key: string): void {
  personKey = key;
}
export const key = (): string => personKey;

/**
 * The process goes on under another session id: nothing of the last one's multiplayer sessions is this
 * one's. What it was started for stays: a colleague's session is read-only under any id.
 */
export function stateForgotten(): void {
  leftIt = colleagueOf !== null;
  byOffice.clear();
  points.clear();
  personKey = "";
}
