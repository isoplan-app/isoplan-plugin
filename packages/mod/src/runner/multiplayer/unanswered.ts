// Every message a colleague sends gets an outcome, unless the multiplayer session ends first (ADR 0014).
// When the owner's agent in Codex ends its turn with one it was given and gave none, it is reminded, at
// most twice; after that Isoplan passes the message on to the owner itself. The rules and the words are
// Claude Code's (hooks/multiplayer-reminders.ts, which has them for a session's own hooks module); here
// each session has its own, and what is due is looked at with every pass of the session's report.
//
// - A reminder counts once it went in, and never follows straight on another's turn, so an agent that won't
//   answer isn't run in a loop; nor on a turn that failed, which may pass, or that ended as its person opened
//   a menu of Isoplan's.
// - An agent whose person stopped its turn is left alone until a turn with a prompt of theirs has ended.
// - An outcome that waits on this computer counts only once the office took it: meanwhile nobody is reminded.

import { randomUUID } from "node:crypto";
import type { MultiplayerPoint } from "@isoplan/protocol";
import type { EndedBy } from "../../data-layer/agent-events/session-state.js";
import { NOT_ANSWERED_WORDS, passedOnText, reminderText } from "../../hooks/multiplayer-notes.js";
import { AGAIN_AFTER_MS, REMIND_AT_MOST } from "../../hooks/multiplayer-reminders.js";
import type { Told } from "../../pipe/pipe.js";
import type { KnownPoint } from "./known-point.js";

/** How often it is tried to pass one on. */
const PASS_ON_AT_MOST = 5;
const KEPT_TURNS = 20;

export interface TurnNow {
  id: string | null;
  open: boolean;
  /** It is open still, but its last model call failed for good. */
  failed: boolean;
  /** The turns that ended lately, by when they did, oldest first. One that a hook had go on ends again. */
  ended: readonly { id: string; at: number; by: EndedBy }[];
}

export interface UnansweredOptions {
  /** By id, as owner-agent.ts keeps them. */
  points: ReadonlyMap<string, KnownPoint>;
  isLive(multiplayer: string): boolean;
  turn(): TurnNow;
  /** The agent is about to be started for something else, whose end is looked at in its turn. */
  startsSoon(): boolean;
  remind(reminder: { key: string; about: MultiplayerPoint; text: string; had(): void }): Promise<void>;
  takeBack(key: string): void;
  passOn(point: MultiplayerPoint, server: string, words: string): Promise<Told>;
  /** It went to its person: what the agent is told of that. */
  passedOn(point: MultiplayerPoint, words: string): void;
  now?: () => number;
}

export interface Unanswered {
  prompted(turn: string, prompt: string): void;
  passed(): void;
  /** It has an outcome. */
  settled(id: string): void;
  /** It was given one, which waits on this computer until the office can be reached. */
  onItsWay(id: string): void;
  /** That one was refused, or the office still has the message without one. */
  due(id: string, why: "refused" | "sent-again"): void;
  /** One the office sent again may still have its outcome waiting here: it says so again on its next connection. */
  linkDropped(server: string): void;
  /** Their multiplayer session is over. */
  over(ids: readonly string[]): void;
}

export function createUnanswered({ points, isLive, turn, startsSoon, remind, takeBack, passOn, passedOn, now = Date.now }: UnansweredOptions): Unanswered {
  let personsTurns: string[] = [];
  /** When the last turn ended whose end was looked at; undefined before the first look, which says nothing of what came before. */
  let last: { at: number; failed: boolean } | undefined;
  let isLeftAlone = false;
  /** The turn that runs, or ended last, had a reminder in it. */
  let isAfterReminder = false;
  /** The reminder that waits to go in. */
  let reminder: { key: string; ids: string[] } | null = null;
  let againAt: number | null = null;
  let isPassing = false;

  const isOpen = (one: KnownPoint) => one.point.state === "sent" && !one.settled && !one.onItsWay && one.shown === one.point.revision && isLive(one.point.multiplayer);
  const remindLater = () => void (againAt = now() + AGAIN_AFTER_MS);

  function remindNow(isAfterAnother: boolean): void {
    const { open, failed } = turn();
    if ((open && !failed) || reminder || startsSoon()) return;
    const all = [...points.values()].filter(isOpen);
    const enough = all.filter(({ reminded }) => reminded >= REMIND_AT_MOST);
    if (enough.length) void passOnAll(enough);
    const toRemind = all.filter(({ reminded }) => reminded < REMIND_AT_MOST);
    if (!toRemind.length) return;
    if (isAfterAnother) return remindLater();
    const mine = (reminder = { key: `mp-reminder:${randomUUID()}`, ids: toRemind.map(({ point }) => point.id) });
    void remind({
      key: mine.key,
      about: toRemind[0]!.point,
      text: reminderText(toRemind.map(({ point }) => point), ""),
      had() {
        if (reminder === mine) reminder = null;
        isAfterReminder = true;
        for (const id of mine.ids) if (points.has(id)) points.get(id)!.reminded++;
      },
    }).then(() => reminder !== mine && takeBack(mine.key));
  }

  async function passOnAll(all: KnownPoint[]): Promise<void> {
    if (isPassing) return;
    isPassing = true;
    try {
      for (const one of all.filter((k) => k.passedOn < PASS_ON_AT_MOST)) {
        one.passedOn++;
        const told = await passOn(one.point, one.server, NOT_ANSWERED_WORDS).catch((err: Error): Told => ({ text: err.message, failed: true }));
        if (points.get(one.point.id) !== one || one.settled) continue;
        if (!told.failed) {
          if (told.held) it.onItsWay(one.point.id);
          else it.settled(one.point.id);
          passedOn(one.point, passedOnText(one.point, told.held));
        } else if (told.settled) it.settled(one.point.id);
        else if (one.passedOn < PASS_ON_AT_MOST) remindLater();
      }
    } finally {
      isPassing = false;
    }
  }

  function turnEnded(by: EndedBy | "failure", isPersons: boolean): void {
    const isAfterAnother = isAfterReminder;
    isAfterReminder = false;
    if (by === "interrupt") {
      isLeftAlone = true;
      return;
    }
    if (isLeftAlone && !isPersons) return;
    isLeftAlone = false;
    if (by === "stop") remindNow(isAfterAnother);
    else remindLater();
  }

  const without = (ids: readonly string[]) => {
    if (!reminder?.ids.some((id) => ids.includes(id))) return;
    takeBack(reminder.key);
    reminder = null;
  };

  const it: Unanswered = {
    prompted(id, prompt) {
      if (!/^\s*Isoplan:/.test(prompt)) personsTurns = [...personsTurns.filter((t) => t !== id), id].slice(-KEPT_TURNS);
    },
    passed() {
      const { id: current, open, failed, ended } = turn();
      const before = last;
      last = { at: Math.max(0, ...ended.map(({ at }) => at)), failed: open && failed };
      if (before) {
        for (const { id, at, by } of ended) if (at > before.at) turnEnded(by, personsTurns.includes(id));
        if (last.failed && !before.failed) turnEnded("failure", current !== null && personsTurns.includes(current));
      }
      const [due] = [...points.values()].filter((one) => one.due).sort((a, b) => a.due!.at - b.due!.at);
      const isDue = !!due && now() - due.due!.at >= AGAIN_AFTER_MS;
      if (isDue)
        for (const one of points.values())
          if (one.due) {
            delete one.due;
            delete one.onItsWay;
          }
      if (!isDue && (againAt === null || now() < againAt)) return;
      againAt = null;
      if (!isLeftAlone) remindNow(false);
    },
    settled(id) {
      const one = points.get(id);
      if (one) {
        one.settled = true;
        delete one.onItsWay;
        delete one.due;
      }
      without([id]);
    },
    onItsWay(id) {
      const one = points.get(id);
      if (one) {
        one.onItsWay = true;
        // What was known of the one before says nothing of this one.
        delete one.due;
      }
      without([id]);
    },
    due(id, why) {
      const one = points.get(id);
      if (one?.onItsWay) one.due = { why, at: one.due?.at ?? now() };
    },
    linkDropped(server) {
      for (const one of points.values()) if (one.server === server && one.due?.why === "sent-again") delete one.due;
    },
    over(ids) {
      for (const id of ids) {
        const one = points.get(id);
        if (one) {
          one.settled = true;
          delete one.held;
        }
      }
      without(ids);
    },
  };
  return it;
}
