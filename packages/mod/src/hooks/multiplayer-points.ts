// The messages between the two sessions of a multiplayer session (isoplan-app#530), as the office sends
// them to this one: a colleague's message to the owner's agent, what the owner chose on the floor, and,
// in the colleague's session, what became of each message. Each becomes a note for the agent, once at
// each revision, and the office is told once it went in, so it stops sending that one. The office sends
// one that is still open again on every connection, so one this module knows is told apart from one an
// agent whose session restarted may have forgotten. A colleague's message waits while its owner's end of the
// multiplayer session is held (multiplayer-ending.ts): it goes in only if the office refuses that.
//
// A colleague who opens their session again has a new agent, which is sent every outcome so far. Those
// they heard already in the session before (`shownBefore`) go in together, as one note that starts no turn.

import type { MultiplayerPoint } from "@isoplan/protocol";
import type { Host } from "./host.js";
import { toldOfEnd } from "./multiplayer-ending.js";
import { heardBeforeText, outcomeText, pointLine, pointText } from "./multiplayer-notes.js";
import { POINTS_PROMPT, promptFile } from "./multiplayer-prompts.js";
import { sendRequest } from "./multiplayer-send.js";
import { factOf, points, type AgentNotes, type Known, type KnownPoint } from "./multiplayer-state.js";

// Messages whose multiplayer session the office hasn't told this one of yet: `multiplayer-state` may come after them. And those that wait for what the office says to an end.
let early: PointCame[] = [];

/** A message as the office at `server` sent it. */
export interface PointCame {
  server: string;
  point: MultiplayerPoint;
  shownBefore?: true;
}

export async function pointCame($: Host, { server, point, shownBefore }: PointCame, notes: AgentNotes): Promise<void> {
  const fact = factOf(point.multiplayer);
  if (!fact || (fact.role === "owner" && fact.state !== "ended" && toldOfEnd(fact.id))) {
    early = [...early.filter((e) => e.point.id !== point.id), { server, point, shownBefore }].slice(-50);
    return;
  }
  const before = points.get(point.id);
  if (before && point.revision < before.point.revision) return;
  if (before && point.revision === before.point.revision) {
    // Sent again: the office missed that it was shown. One still held is shown in its time.
    if (before.held === undefined) shownTo($, before);
    return;
  }
  notes.drop((about) => about.note === "point" && about.point === point.id);
  heardBefore(point.multiplayer, fact.other, notes, (id) => id !== point.id);
  const now: KnownPoint = { point, server, ...(before?.shown === undefined ? {} : { shown: before.shown }), ...(before?.told && { told: true as const }), reminded: 0, passedOn: 0 };
  points.set(point.id, now);
  if (fact.role === "owner") await ownersPoint($, fact, now, before, notes);
  else if (shownBefore && point.state !== "sent") {
    now.held = point.revision;
    heardBefore(point.multiplayer, fact.other, notes, () => true, now);
  } else colleaguesPoint($, fact, now, notes);
}

/** The state came, or the office refused an end: the messages that waited for it. */
export async function earlyPoints($: Host, notes: AgentNotes): Promise<void> {
  const waiting = early;
  early = [];
  for (const came of waiting) await pointCame($, came, notes);
}

async function ownersPoint($: Host, fact: Known, now: KnownPoint, before: KnownPoint | undefined, notes: AgentNotes): Promise<void> {
  const { point } = now;
  // One the agent gave no outcome is reminded of until it has one: any other state is its outcome.
  if (point.state !== "sent") {
    now.settled = true;
    notes.drop((about) => about.note === "reminder" && about.points.includes(point.id));
  }
  const over = fact.state === "ended" || point.state === "closed";
  // What the agent did itself, or passed on in its person's words here, is no news to it.
  const news = !over && (point.state === "sent" || (point.state === "waiting-for-owner" ? !before : point.by === "owner" && point.ownerSaid === undefined));
  if (!news) return shownTo($, now);
  if (point.state === "sent" && !now.told) {
    now.told = true;
    $.ui.log(pointLine(point));
  }
  const text = pointText(await promptFile($, POINTS_PROMPT), point);
  if (points.get(point.id) !== now) return;
  now.held = point.revision;
  // Waiting for the owner already as this module started: the agent is told, but it was no news to start a turn for.
  // Settled by the owner on the floor, it is their own word, which goes in though they stopped their agent before.
  notes.add({ text, ...(point.state === "waiting-for-owner" ? { noWake: true as const } : point.state !== "sent" && { fromItsPerson: true as const }), multiplayer: { note: "point", point: point.id, multiplayer: point.multiplayer, revision: point.revision, server: now.server } });
}

function colleaguesPoint($: Host, fact: Known, now: KnownPoint, notes: AgentNotes): void {
  const { point } = now;
  if (point.state === "sent") return shownTo($, now);
  now.held = point.revision;
  // That it ended is said once for the session; a message it closed goes in beside that.
  notes.add({ text: outcomeText(point, fact.other), ...(point.state === "closed" && { noWake: true as const }), multiplayer: { note: "point", point: point.id, multiplayer: point.multiplayer, revision: point.revision, server: now.server } });
}

// The one note of the messages its person heard about already that waits for the colleague's agent: made anew
// with those of it that `stays` keeps, and `more`. One on its way in now isn't here any more, and stays as it is.
function heardBefore(multiplayer: string, owner: string, notes: AgentNotes, stays: (id: string) => boolean, more?: KnownPoint): void {
  const waiting: string[] = [];
  notes.drop((about) => about.note === "heard-before" && about.multiplayer === multiplayer && (about.points.some((p) => !stays(p.point)) || !!more) && waiting.push(...about.points.map((p) => p.point)) > 0);
  const all = [...waiting.filter(stays).flatMap((id) => points.get(id) ?? []), ...(more ? [more] : [])].map((k) => k.point);
  if (all.length) notes.add({ text: heardBeforeText(all, owner), noWake: true, multiplayer: { note: "heard-before", multiplayer, points: all.map((p) => ({ point: p.id, revision: p.revision })) } });
}

/** The agent was shown a message at `revision`, or needs none of it: the office stops sending that one. One that couldn't be told is sent again. */
export function pointShown($: Host, id: string, revision: number): void {
  const known = points.get(id);
  if (!known) return;
  known.shown = Math.max(known.shown ?? 0, revision);
  if (known.held === revision) delete known.held;
  void sendRequest($, { do: "point-shown", server: known.server, point: id, revision });
}
const shownTo = ($: Host, known: KnownPoint) => pointShown($, known.point.id, known.point.revision);

/** It has an outcome, the agent's own or one from before: no note of it, and no reminder. */
export function pointSettled(id: string, notes: AgentNotes): void {
  const known = points.get(id);
  if (known) {
    known.settled = true;
    delete known.onItsWay;
    delete known.due;
  }
  notes.drop((about) => about.note === "reminder" && about.points.includes(id));
}

/** The agent gave it an outcome that waits on this computer until the office can be reached: no reminder until it is known whether the office took it (multiplayer-reminders.ts). */
export function outcomeOnItsWay(id: string, notes: AgentNotes): void {
  const known = points.get(id);
  if (known) {
    known.onItsWay = true;
    // One given anew: what was known of the one before says nothing of this one.
    delete known.due;
  }
  notes.drop((about) => about.note === "reminder" && about.points.includes(id));
}

/** The office took an outcome that waited here. `text`: what the agent still has to do, its person deciding on the message; one this module passed on itself was said beside that already, so it starts no turn. */
export function heldOutcomeTaken(id: string, text: string | undefined, notes: AgentNotes): void {
  const known = points.get(id);
  if (!known || known.settled) return;
  pointSettled(id, notes);
  if (text !== undefined) notes.add({ text, ...(known.passedOn > 0 && { noWake: true as const }), multiplayer: { note: "passed-on", multiplayer: known.point.multiplayer } });
}

/** A multiplayer session ended: nothing of its messages waits for this session's agent any more. */
export function pointsOver(multiplayer: string, notes: AgentNotes): void {
  notes.drop((about) => ((about.note === "point" || about.note === "heard-before" || about.note === "passed-on") && about.multiplayer === multiplayer) || (about.note === "reminder" && about.points.some((id) => points.get(id)?.point.multiplayer === multiplayer)));
  for (const known of points.values())
    if (known.point.multiplayer === multiplayer) {
      known.settled = true;
      delete known.held;
    }
}

export function pointsForgotten(): void {
  early = [];
}
