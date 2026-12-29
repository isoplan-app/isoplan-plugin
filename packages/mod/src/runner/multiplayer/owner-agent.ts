// What the agent of an owner's Codex session is told of its multiplayer session (isoplan-app#530), as the
// hooks module tells one in Claude Code (hooks/multiplayer-register.ts, -points.ts): that its person
// invited someone on the floor, who needs a brief; each message of the colleague's, once at each revision;
// what its person decided on the floor; and that it ended. What it owes an outcome is in unanswered.ts.
//
// - All of it is notes (agent-notes.ts). One the agent has to do something about waits for its turn to end
//   (`holds: false`), since what its person sees then is a line in place of a prompt and the note itself goes
//   in with that; as anything else, it goes sooner with a tool call's answer.
// - The words of a message are a colleague's, so they are never saved here (ADR 0004). Only its id and
//   revision are, in the note's key: an app that starts again isn't given the same one twice.
// - The person's own lines are the session's to show (codex/multiplayer/).
// - While the end that its person asked for waits for the office, their colleague's messages wait too.

import { randomUUID } from "node:crypto";
import type { MultiplayerFact } from "@isoplan/protocol";
import { briefAskText, endedNoteText, pointText } from "../../hooks/multiplayer-notes.js";
import { POINTS_PROMPT } from "../../hooks/multiplayer-prompts.js";
import { withCleanNames } from "../../hooks/multiplayer-names.js";
import type { DataLayerLine, HeldEndedLine } from "../../lines.js";
import type { MultiplayerPointLine, MultiplayerStateLine } from "../../multiplayer/lines.js";
import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { Told } from "../../pipe/pipe.js";
import type { NoteToAdd } from "../agent-notes.js";
import type { KnownPoint } from "./known-point.js";
import { lineFor, LINES_PROMPT, type LineFor } from "./lines-in-codex.js";
import { createUnanswered, type TurnNow } from "./unanswered.js";

export const BRIEF_IN_CODEX_PROMPT = "prompts/multiplayer-brief-in-codex.md";

export interface OwnerAgentOptions {
  /** The notes of the session's lead (agent-notes.ts); `startsSoon`: it will be started for one that waits. */
  notes: { add(note: NoteToAdd, had?: () => void): void; drop(isIt: (key: string) => boolean): void; startsSoon(): boolean };
  /** The lead's turn, as its hooks tell of it. */
  turn(): TurnNow;
  /** Sends the office something as the session's agent (multiplayer/send.ts). */
  request(request: MultiplayerRequest): Promise<Told>;
  /** The agent has a message as it stands at `revision`: its office sends that no more. */
  shown(server: string, point: string, revision: number): void;
  /** Whether its person asked to end this one, and its office hasn't refused that. */
  isEnding(server: string, multiplayer: string): boolean;
  /** A prompt file's text. */
  prompt(file: string): Promise<string>;
  log(text: string): void;
  now?: () => number;
}

export interface OwnerAgent {
  /** A line of the app's on its way to the session. */
  took(line: DataLayerLine): void;
  /** What came of something its agent or its person asked of the office. */
  asked(request: MultiplayerRequest, told: Told): void;
  /** A prompt of the turn `turn`. */
  prompted(turn: string, prompt: string): void;
  /** Once a second or so, while the session is reported. */
  passed(): void;
  /** Those that are its person's own, live, and not about to end. */
  live(): InOffice[];
  /** Those of either side that haven't ended, and aren't about to. */
  open(): InOffice[];
}

type InOffice = MultiplayerFact & { server: string };

const briefKey = (id: string, asked: string | undefined) => `mp-brief:${id}:${asked ?? ""}`;
const pointKey = (id: string, revision: number) => `mp-point:${id}:${revision}`;

export function createOwnerAgent(o: OwnerAgentOptions): OwnerAgent {
  const facts = new Map<string, MultiplayerFact[]>();
  const points = new Map<string, KnownPoint>();
  /** Messages whose multiplayer session isn't known here yet, or is about to end. */
  let early: MultiplayerPointLine[] = [];
  let taking = Promise.resolve(); // the lines, one after another, since one may wait for a prompt file

  const known = (): InOffice[] => [...facts].flatMap(([server, all]) => all.map((fact) => ({ ...fact, server })));
  const factOf = (id: string) => known().find((fact) => fact.id === id);
  const open = () => known().filter((fact) => fact.state !== "ended" && !o.isEnding(fact.server, fact.id));
  const live = () => open().filter((fact) => fact.role === "owner" && fact.state === "live");
  const inTurn = (work: () => void | Promise<void>): void => {
    taking = taking.then(work).catch((err: Error) => o.log(`something about its multiplayer session couldn't be told to its agent: ${err.message}`));
  };
  const text = (file: string) => o.prompt(file).catch((err: Error) => (o.log(`${file} couldn't be read: ${err.message}`), ""));
  const line = async (what: LineFor, person?: string) => lineFor(await text(LINES_PROMPT), what, person);
  const drop = (...prefixes: string[]) => o.notes.drop((key) => prefixes.some((prefix) => key.startsWith(prefix)));
  /** One the agent is started for, or not (`line` null). */
  const add = (note: Pick<NoteToAdd, "line" | "text" | "fromItsPerson"> & { key: string }, had?: () => void) => o.notes.add({ ...note, ...(note.line !== null && { holds: false as const }), isNeverSaved: true }, had);

  const unanswered = createUnanswered({
    points,
    isLive: (id) => live().some((fact) => fact.id === id),
    turn: o.turn,
    startsSoon: o.notes.startsSoon,
    remind: async ({ key, about, text: words, had }) => add({ key, line: await line("reminder", about.from), text: words }, had),
    takeBack: (key) => drop(key),
    passOn: async (point, server, words) => {
      const told = await o.request({ do: "give-outcome", server, key: `isoplan-not-answered-${point.id}-${point.revision}`, point: point.id, outcome: point.kind === "question" ? "asking-owner" : "owner-chooses", words });
      return told;
    },
    passedOn: (point, words) => add({ key: `mp-passed-on:${point.id}:${point.revision}`, line: null, text: words }),
    ...(o.now && { now: o.now }),
  });

  async function stateCame({ server, sessions }: MultiplayerStateLine): Promise<void> {
    const before = facts.get(server) ?? [];
    facts.set(server, sessions);
    for (const fact of sessions.filter(({ role }) => role === "owner")) {
      if (fact.state === "writing") await askForBrief(fact);
      else drop(briefKey(fact.id, undefined));
      if (fact.state !== "ended") continue;
      over(fact.id);
      if (fact.news) add({ key: `mp-ended:${fact.id}`, line: null, text: endedNoteText(fact) });
    }
    // One the office tells of no more is over for this session, such as an invitation taken back.
    for (const { id } of before) if (!sessions.some((fact) => fact.id === id)) over(id);
    await earlyOnes();
  }

  async function askForBrief(fact: MultiplayerFact): Promise<void> {
    const key = briefKey(fact.id, fact.briefAsked);
    o.notes.drop((other) => other.startsWith(briefKey(fact.id, undefined)) && other !== key);
    add({ key, line: await line("brief", fact.other), text: briefAskText(await text(BRIEF_IN_CODEX_PROMPT), fact), fromItsPerson: true });
  }

  function over(id: string): void {
    const ids = [...points.values()].filter(({ point }) => point.multiplayer === id).map(({ point }) => point.id);
    drop(briefKey(id, undefined), ...ids.flatMap((point) => [`mp-point:${point}:`, `mp-passed-on:${point}:`, `mp-to-decide:${point}`]));
    unanswered.over(ids);
    early = early.filter(({ point }) => point.multiplayer !== id);
  }

  async function pointCame(came: MultiplayerPointLine): Promise<void> {
    const { point, server } = came;
    const fact = factOf(point.multiplayer);
    if (!fact || (fact.role === "owner" && fact.state !== "ended" && o.isEnding(server, fact.id))) {
      early = [...early.filter((other) => other.point.id !== point.id), came].slice(-50);
      return;
    }
    if (fact.role !== "owner") return;
    const before = points.get(point.id);
    if (before && point.revision < before.point.revision) return;
    if (before && point.revision === before.point.revision) {
      // Sent again: the office missed that the agent has it. One that still waits is told in its time.
      if (before.held === undefined) had(before);
      if (before.onItsWay) unanswered.due(point.id, "sent-again");
      return;
    }
    drop(`mp-point:${point.id}:`);
    const now: KnownPoint = { point, server, ...(before?.shown !== undefined && { shown: before.shown }), reminded: 0, passedOn: 0 };
    points.set(point.id, now);
    // Any other state is its outcome.
    if (point.state !== "sent") unanswered.settled(point.id);
    // What the agent did itself, or passed on in its person's words, is no news to it.
    const isNews = fact.state !== "ended" && (point.state === "sent" || (point.state === "waiting-for-owner" ? !before : point.state !== "closed" && point.by === "owner" && point.ownerSaid === undefined));
    if (!isNews) return had(now);
    now.held = point.revision;
    const [rules, lines] = await Promise.all([text(POINTS_PROMPT), text(LINES_PROMPT)]);
    const asked = point.state === "waiting-for-owner" ? null : lineFor(lines, point.state === "sent" ? "message" : "decided", point.from);
    // Its person's own word goes in though they stopped their agent before.
    add({ key: pointKey(point.id, point.revision), line: asked, text: pointText(rules, point, ""), ...(asked !== null && point.state !== "sent" && { fromItsPerson: true as const }) }, () => had(now));
  }

  function had(one: KnownPoint): void {
    const { id, revision } = one.point;
    one.shown = Math.max(one.shown ?? 0, revision);
    if (one.held === revision) delete one.held;
    o.shown(one.server, id, revision);
  }

  async function earlyOnes(): Promise<void> {
    const waiting = early;
    early = [];
    for (const came of waiting) await pointCame(came);
  }

  /** The office refused what waited here while it couldn't be reached. An end is its person's to hear of. */
  async function refused({ what, point, settled, text: why }: HeldEndedLine): Promise<void> {
    if (what !== "outcome" && what !== "brief" && what !== "invitation") return;
    if (point !== undefined) {
      if (settled) unanswered.settled(point);
      else unanswered.due(point, "refused");
    }
    add({ key: `mp-refused:${randomUUID()}`, line: await line("refused"), text: why });
  }

  /** The office took an outcome that waited here. `words`: what the agent still has to do, its person deciding. */
  async function outcomeTaken(id: string, words: string | undefined): Promise<void> {
    const one = points.get(id);
    if (!one || one.settled) return;
    unanswered.settled(id);
    // One that Isoplan passed on itself was said beside that already.
    if (words !== undefined) add({ key: `mp-to-decide:${id}`, line: one.passedOn ? null : await line("to-decide", one.point.from), text: words });
  }

  return {
    took(came) {
      if (came.type === "multiplayer-state") {
        const state = withCleanNames(came) as MultiplayerStateLine;
        inTurn(() => stateCame(state));
      } else if (came.type === "multiplayer-point") {
        const point = withCleanNames(came) as MultiplayerPointLine;
        inTurn(() => pointCame(point));
      } else if (came.type === "multiplayer-outcome-taken") inTurn(() => outcomeTaken(came.point, came.text));
      else if (came.type === "held-ended") inTurn(() => refused(came));
      else if (came.type === "status" && came.state !== "connected") unanswered.linkDropped(came.server);
    },
    asked(request, told) {
      if (request.do === "write-brief" && !told.failed) drop(briefKey(request.multiplayer, undefined));
      if (request.do !== "give-outcome") return;
      if (told.held) unanswered.onItsWay(request.point);
      else if (!told.failed || told.settled) unanswered.settled(request.point);
    },
    prompted: unanswered.prompted,
    passed() {
      if (early.some(({ server, point }) => factOf(point.multiplayer)?.role === "owner" && !o.isEnding(server, point.multiplayer))) inTurn(earlyOnes);
      unanswered.passed();
    },
    live,
    open,
  };
}
