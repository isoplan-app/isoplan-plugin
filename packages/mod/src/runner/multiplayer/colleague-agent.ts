// What the agent of a colleague's Codex session is told of its multiplayer session (isoplan-app#530), as
// the hooks module tells one in Claude Code (hooks/multiplayer-register.ts, -points.ts, -heard.ts):
//
// - What the owner and their agent write, one quiet note for each message: it goes in with a tool call's
//   answer or its person's next prompt, never starts a turn, and its person is shown nothing of it. The
//   office hears how far the agent has it, so an app that starts again is sent the rest.
// - What became of each message it sent, once at each revision: that starts a turn, for it to tell its
//   person. One that only the end closed is quiet.
// - Whether the owner's session is there, as it joins, and that it is back where the agent was told it
//   wasn't; and that the multiplayer session ended.
//
// The words of the conversation and of the messages are never saved here (ADR 0004). An outcome is known
// again by its id and revision, in the note's key; the conversation by what the office was told.

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import { withCleanNames } from "../../hooks/multiplayer-names.js";
import { endedNoteText, heardBeforeText, outcomeText, ownerAwayText, ownerBackText } from "../../hooks/multiplayer-notes.js";
import type { DataLayerLine } from "../../lines.js";
import { HELD_CHARS, HELD_MAX } from "../../multiplayer/heard.js";
import { heardHeading, saidText } from "../../multiplayer/heard-text.js";
import type { MultiplayerHeardLine, MultiplayerPointLine, MultiplayerStateLine } from "../../multiplayer/lines.js";
import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { Told } from "../../pipe/pipe.js";
import type { NoteToAdd } from "../agent-notes.js";
import { lineFor, LINES_PROMPT, type LineFor } from "./lines-in-codex.js";

export interface ColleagueAgentOptions {
  /** The notes of the session's lead (agent-notes.ts); `told`: the keys of those it was told, oldest first. */
  notes: { add(note: NoteToAdd, had?: () => void): void; drop(isIt: (key: string) => boolean): void; told(): readonly string[] };
  /** The agent has the message as it stands at `revision`: its office sends that no more. */
  shown(server: string, point: string, revision: number): void;
  /** The agent has the conversation up to and with the message `said`. */
  heard(server: string, multiplayer: string, said: string): void;
  /** A prompt file's text. */
  prompt(file: string): Promise<string>;
  log(text: string): void;
  now?: () => number;
}

export interface ColleagueAgent {
  /** A line of the app's on its way to the session. */
  took(line: DataLayerLine): void;
  /** What came of something its agent or its person asked of the office. */
  asked(request: MultiplayerRequest, told: Told): void;
}

type Fact = MultiplayerFact & { server: string };

const SOME_MISSED = "Some of what they wrote before now didn't come.";
const heardKey = (multiplayer: string, said = "") => `mp-heard:${multiplayer}:${said}`;
const missedKey = (multiplayer: string) => `mp-heard-missed:${multiplayer}`;
const pointKey = (id: string, revision: number | "" = "") => `mp-outcome:${id}:${revision}`;
const awayKey = (multiplayer: string, at: number | "" = "") => `mp-away:${multiplayer}:${at}`;
const backKey = (multiplayer: string, at: number | "" = "") => `mp-back:${multiplayer}:${at}`;

export function createColleagueAgent(o: ColleagueAgentOptions): ColleagueAgent {
  const now = o.now ?? Date.now;
  const facts = new Map<string, MultiplayerFact[]>();
  /** Each message by its id: the revision known here, and whether a note of it still waits. */
  const points = new Map<string, { multiplayer: string; revision: number; waits: boolean }>();
  /** What waits of each conversation, oldest first, with how long each is. */
  const waiting = new Map<string, { id: string; length: number }[]>();
  /** Outcomes whose multiplayer session isn't known here yet. */
  let early: MultiplayerPointLine[] = [];
  let taking = Promise.resolve(); // the lines, one after another, since one may wait for a prompt file

  const factOf = (id: string): Fact | undefined => [...facts].flatMap(([server, all]) => all.map((fact) => ({ ...fact, server }))).find((fact) => fact.id === id);
  const inTurn = (work: () => void | Promise<void>): void => {
    taking = taking.then(work).catch((err: Error) => o.log(`something about its multiplayer session couldn't be told to its agent: ${err.message}`));
  };
  const line = async (what: LineFor, person?: string) => lineFor(await o.prompt(LINES_PROMPT).catch((err: Error) => (o.log(`${LINES_PROMPT} couldn't be read: ${err.message}`), "")), what, person);
  const drop = (...prefixes: string[]) => o.notes.drop((key) => prefixes.some((prefix) => key.startsWith(prefix)));
  const quiet = (key: string, text: string, had?: () => void) => o.notes.add({ key, line: null, text }, had);

  // ── The conversation ─────────────────────────────────────────────────────────────────────────

  function heardCame({ server, multiplayer, said, missed }: MultiplayerHeardLine): void {
    const owner = factOf(multiplayer)?.other;
    const heading = heardHeading(owner);
    const before = waiting.get(multiplayer) ?? [];
    const news = said.filter(({ id }) => !before.some((one) => one.id === id));
    const all = [...before, ...news.map(({ id, text = "" }) => ({ id, length: text.length }))];
    const tooMuch = tooManyOf(all);
    for (const { id } of all.splice(0, tooMuch)) o.notes.drop((key) => key === heardKey(multiplayer, id));
    waiting.set(multiplayer, all);
    const add = (key: string, text: string, had?: () => void) => o.notes.add({ key, line: null, text, heading, isNeverSaved: true, mayComeAgain: true }, had);
    if (missed || tooMuch) {
      drop(missedKey(multiplayer));
      add(missedKey(multiplayer), SOME_MISSED);
    }
    // One that waits already is given again, for the connection it came on to hear that it was told.
    for (const one of said) if (all.some(({ id }) => id === one.id)) add(heardKey(multiplayer, one.id), saidText(one, owner), () => hadUpTo(server, multiplayer, one.id));
  }

  /** How many of the oldest are past what is held for one conversation. */
  function tooManyOf(all: readonly { length: number }[]): number {
    let count = Math.max(0, all.length - HELD_MAX);
    let chars = all.slice(count).reduce((sum, { length }) => sum + length, 0);
    for (; chars > HELD_CHARS && count < all.length - 1; count++) chars -= all[count]!.length;
    return count;
  }

  function hadUpTo(server: string, multiplayer: string, id: string): void {
    const all = waiting.get(multiplayer) ?? [];
    waiting.set(multiplayer, all.slice(all.findIndex((one) => one.id === id) + 1));
    o.heard(server, multiplayer, id);
  }

  function heardOver(multiplayer: string): void {
    waiting.delete(multiplayer);
    drop(heardKey(multiplayer), missedKey(multiplayer));
  }

  // ── How it stands ────────────────────────────────────────────────────────────────────────────

  async function stateCame({ server, sessions }: MultiplayerStateLine): Promise<void> {
    const before = facts.get(server) ?? [];
    facts.set(server, sessions);
    for (const fact of sessions.filter(({ role }) => role === "colleague")) {
      if (fact.state === "live") ownerThere(fact, before.some(({ id, state }) => id === fact.id && state === "live"));
      else if (fact.state === "ended") {
        over(fact.id);
        if (fact.news) quiet(`mp-ended:${fact.id}`, endedNoteText(fact, "a new Codex session"));
      }
    }
    for (const { id } of before) if (!sessions.some((fact) => fact.id === id)) over(id);
    const came = early;
    early = [];
    for (const point of came) await pointCame(point);
  }

  /** The first that this app hears of it live says whether the owner is there. Later changes are for whoever asks, but that they are back for an agent that was told they are away. */
  function ownerThere(fact: MultiplayerFact, wasLive: boolean): void {
    const { id, other, otherAway } = fact;
    drop(backKey(id));
    if (!otherAway) {
      drop(awayKey(id));
      return backAgain(fact);
    }
    if (wasLive || wasToldAway(id)) return;
    quiet(awayKey(id, now()), ownerAwayText(other), () => {
      // They may have come back while it went in.
      const latest = factOf(id);
      if (latest?.state === "live" && !latest.otherAway) backAgain(latest);
    });
  }

  function backAgain({ id, other }: MultiplayerFact): void {
    if (wasToldAway(id)) quiet(backKey(id, now()), ownerBackText(other));
  }

  /** Also before this app started: what it was told is kept with the session. */
  const wasToldAway = (id: string): boolean => !!o.notes.told().findLast((key) => key.startsWith(awayKey(id)) || key.startsWith(backKey(id)))?.startsWith(awayKey(id));

  /** Nothing of its messages waits for the agent any more. What is left of the conversation still goes in, but where its own person ended it (`asked`). */
  function over(id: string): void {
    drop(awayKey(id), backKey(id));
    for (const [point, one] of points)
      if (one.multiplayer === id) {
        drop(pointKey(point));
        one.waits = false;
      }
    early = early.filter(({ point }) => point.multiplayer !== id);
  }

  // ── What became of its messages ──────────────────────────────────────────────────────────────

  async function pointCame(came: MultiplayerPointLine): Promise<void> {
    const { point, server, shownBefore } = came;
    const { id, revision, multiplayer, state } = point;
    const fact = factOf(multiplayer);
    if (!fact) {
      early = [...early.filter((other) => other.point.id !== id), came].slice(-50);
      return;
    }
    if (fact.role !== "colleague") return;
    const before = points.get(id);
    if (before && revision < before.revision) return;
    const isSame = before?.revision === revision;
    if (isSame && before.waits) return;
    const known = { multiplayer, revision, waits: false };
    points.set(id, known);
    const had = () => {
      known.waits = false;
      o.shown(server, id, revision);
    };
    if (!isSame) drop(pointKey(id));
    // What it sent itself is no news to it, and one sent again is one the office missed that it has.
    if (isSame || state === "sent") return had();
    known.waits = true;
    const text = shownBefore ? heardBeforeText([point], fact.other) : outcomeText(point, fact.other);
    const asks = shownBefore || state === "closed" ? null : await line("outcome", fact.other);
    o.notes.add({ key: pointKey(id, revision), line: asks, text, ...(asks !== null && { holds: false as const }), isNeverSaved: true }, had);
  }

  return {
    took(came) {
      if (came.type === "multiplayer-state") inTurn(() => stateCame(withCleanNames(came) as MultiplayerStateLine));
      else if (came.type === "multiplayer-point") inTurn(() => pointCame(withCleanNames(came) as MultiplayerPointLine & { point: MultiplayerPoint }));
      else if (came.type === "multiplayer-heard") inTurn(() => heardCame(came));
      else if (came.type === "held-ended" && came.what === "message") inTurn(async () => o.notes.add({ line: await line("refused"), text: came.text, isNeverSaved: true }));
    },
    asked(request, told) {
      // Also while it waits for the office: should that refuse the end, all that waits is given again (multiplayer/in-sessions.ts).
      if (request.do === "end" && (told.held || !told.failed)) heardOver(request.multiplayer);
    },
  };
}
