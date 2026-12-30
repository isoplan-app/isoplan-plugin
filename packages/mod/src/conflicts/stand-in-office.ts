// An office for the tests of an app's side: it opens a conflict between two sessions as they edit, passes
// on what the protocol says it does, and keeps the rules that the app goes by. It takes and sends only
// what the protocol's schemas take. The real one's own rules are tested in the app's repo, and the two
// together end to end there. Everything it ever got and sent is there to look at, as an office that keeps it
// all would have it, and one that isn't honest is made with `changes`.

import { randomBytes } from "node:crypto";
import {
  ConflictChangedMessageSchema,
  ConflictCheckedMessageSchema,
  ConflictCheckMessageSchema,
  ConflictCheckPassedOnMessageSchema,
  ConflictCompareMessageSchema,
  ConflictMessageSchema,
  ConflictOutcomeAnswerMessageSchema,
  ConflictOutcomeMessageSchema,
  ConflictToldMessageSchema,
  ConflictToldShownMessageSchema,
  type ConflictOutcomeMessage,
  type ConflictStanding,
  type ConflictState,
} from "@isoplan/protocol";
import type { ConflictsSent, ConflictsTaken, SendToOffice } from "./messages.js";

const FROM_APP = { "conflict-check": ConflictCheckMessageSchema, "conflict-checked": ConflictCheckedMessageSchema, "conflict-outcome": ConflictOutcomeMessageSchema, "conflict-told-shown": ConflictToldShownMessageSchema, "conflict-changed": ConflictChangedMessageSchema };
const TO_APP = { conflict: ConflictMessageSchema, "conflict-check": ConflictCheckPassedOnMessageSchema, "conflict-checked": ConflictCheckedMessageSchema, "conflict-compare": ConflictCompareMessageSchema, "conflict-told": ConflictToldMessageSchema, "conflict-outcome-answer": ConflictOutcomeAnswerMessageSchema };

export interface Side {
  session: string;
  person: string;
  agent: string;
  /** Takes what the office sends; null while its app can't be reached. */
  took: ((message: ConflictsTaken) => void) | null;
  closed?: boolean;
  own?: boolean;
  title?: string;
}

interface Kept {
  side: Side;
  revision: number;
  shown: number;
  /** By the app of its computer, while the session was closed: the session itself is told all the same. */
  shownToComputer: number;
  holds: string | null;
}

export class StandInOffice {
  readonly server: string;
  /** All that came from the apps, and all that went to them, in order. */
  readonly got: (ConflictsSent & { from: string })[] = [];
  readonly sent: (ConflictsTaken & { to: string })[] = [];
  /** Never pass a comparison on, or its answer. */
  silent = false;
  /** What it makes of a message on its way to an app. */
  changes: (message: ConflictsTaken & { to: string }) => ConflictsTaken = ({ to: _, ...message }) => message;
  waitHours = 4;
  rounds = 2;
  noMoreRounds = false;
  private open: { id: string; state: ConflictState | "comparing"; round: number; said: (ConflictStanding["said"] & { holds: string | null }) | null; sides: [Kept, Kept] } | null = null;
  /** The last one that ended with nothing to agree on: it may be asked for again. */
  private over: StandInOffice["open"] = null;

  constructor(
    readonly fileKey: string,
    server = "https://office.example",
  ) {
    this.server = server;
  }

  /** `later` edited the file that `earlier` had edited: the note, with the other side to agree with. */
  opens(later: Side, earlier: Side, between: { shownBefore?: true } = {}): string {
    const id = `cf-${randomBytes(12).toString("hex")}`;
    const kept = (side: Side): Kept => ({ side, revision: 0, shown: 0, shownToComputer: 0, holds: null });
    this.open = { id, state: "comparing", round: 0, said: null, sides: [kept(later), kept(earlier)] };
    this.note(later, between);
    return id;
  }

  /** The note alone, to either side, for the conflict that is open. */
  note(to: Side, between: { shownBefore?: true; again?: true } = {}): void {
    const [me, other] = this.sidesOf(to.session);
    this.send(me.side, {
      type: "conflict",
      v: 1,
      agent: me.side.agent,
      file: "src/cart.ts",
      key: this.fileKey,
      text: `${other.side.person}'s agent edited src/cart.ts just now.\nCheck that your change and theirs fit together before going on.`,
      between: { id: this.open!.id, waitHours: this.waitHours, ...this.otherSide(other), ...(this.noMoreRounds && { noMoreRounds: true as const }), ...between },
    });
  }

  /** The connection of `side`'s app, as it sends. */
  sendOf(side: Side): SendToOffice {
    return (message) => {
      if (!side.took) return false;
      FROM_APP[message.type].parse(message);
      this.got.push({ ...message, from: side.session });
      queueMicrotask(() => this.take(side, message));
      return true;
    };
  }

  /** It has started again, and forgotten all. */
  restarts(): void {
    this.open = null;
  }

  /** Tells `side` how it stands, as it does once that is connected again. */
  tellAgain(side: Side): void {
    this.tell(this.sidesOf(side.session)[0], true);
  }

  /** Nobody answered in time. */
  noAnswer(to: Side): void {
    const [me] = this.sidesOf(to.session);
    me.revision++;
    this.send(me.side, { type: "conflict-told", v: 1, conflict: { ...this.standing(me), state: "no-answer" } });
  }

  /** Nobody ever answered: it is left to the people. */
  givesUp(): void {
    this.open!.state = "for-people";
    for (const kept of this.open!.sides) {
      kept.revision++;
      this.tell(kept);
    }
  }

  get state(): string | undefined {
    return this.open?.state;
  }

  /** The hash each side said last. */
  get holds(): (string | null)[] {
    return this.open!.sides.map((s) => s.holds);
  }

  /** Whether all that a side was told was shown there. */
  shown(side: Side): boolean {
    const [me] = this.sidesOf(side.session);
    return me.shown === me.revision;
  }

  private sidesOf(session: string): [Kept, Kept] {
    const [a, b] = this.open!.sides;
    return a.side.session === session ? [a, b] : [b, a];
  }

  private otherSide = ({ side }: Kept) => ({ session: side.session, person: side.person, ...(side.own && { own: true as const }), ...(side.title && { title: side.title }), ...(side.closed && { closed: true as const }) });

  private standing(me: Kept): ConflictStanding {
    const { id, state, round, said } = this.open!;
    const [, other] = this.sidesOf(me.side.session);
    const { holds: _, ...words } = said!;
    return { id, session: me.side.session, agent: me.side.agent, fileKey: this.fileKey, with: this.otherSide(other), revision: me.revision, state: state as ConflictState, round, said: words, ...((this.noMoreRounds || round >= this.rounds) && { noMoreRounds: true }) };
  }

  private send(side: Side, message: ConflictsTaken): void {
    // As it comes over the wire: what the schema doesn't know is gone.
    const parsed = TO_APP[message.type].parse(this.changes({ ...message, to: side.session })) as ConflictsTaken;
    if (!side.took) return;
    this.sent.push({ ...parsed, to: side.session });
    const { took } = side;
    queueMicrotask(() => took(parsed));
  }

  private tell(me: Kept, again = false): void {
    if (!this.open?.said || (me.side.closed && this.open.state !== "agreed")) return;
    const shownBefore = (me.side.closed ? me.shownToComputer : me.shown) >= me.revision;
    if (shownBefore && !again) return;
    this.send(me.side, { type: "conflict-told", v: 1, conflict: this.standing(me), ...(shownBefore && { shownBefore: true as const }) });
  }

  private take(side: Side, message: ConflictsSent): void {
    if (message.type === "conflict-changed") return;
    if (!this.open && this.over?.id === message.id && message.type === "conflict-check") this.open = this.over;
    if (!this.open || this.open.id !== message.id) {
      if (message.type === "conflict-check") this.send(side, { type: "conflict-checked", v: 1, id: message.id, session: side.session, answers: message.publicKey, result: "cannot-tell" });
      if (message.type === "conflict-outcome") this.send(side, { type: "conflict-outcome-answer", v: 1, id: message.id, key: message.key, ok: false, code: "unknown-conflict", instead: "This office has no such conflict open for your session." });
      return;
    }
    const [me, other] = this.sidesOf(side.session);
    if (message.type === "conflict-check") {
      if (!this.silent) this.send(other.side, { ...message, session: other.side.session, agent: other.side.agent, fileKey: this.fileKey, by: me.side.session, waitHours: this.waitHours, ...(this.open.state === "agreed" && { agreed: true as const }) });
    } else if (message.type === "conflict-checked") {
      if (message.result === "key") return this.send(other.side, message);
      if (this.open.state === "agreed") return this.comparedAgain(message.result);
      if (message.session === me.side.session) this.send(other.side, message);
      if (message.result !== "touches" && !this.open.said) [this.over, this.open] = [this.open, null];
    } else if (message.type === "conflict-told-shown") {
      const shown = side.closed ? "shownToComputer" : "shown";
      me[shown] = Math.max(me[shown], message.revision);
      if (this.open.state !== "agreed" || message.holds === undefined || message.revision < me.revision) return;
      me.holds = message.holds;
      this.compares();
    } else this.outcome(me, other, message);
  }

  private outcome(me: Kept, other: Kept, message: ConflictOutcomeMessage): void {
    const open = this.open!;
    const answer = { type: "conflict-outcome-answer", v: 1, id: open.id, key: message.key } as const;
    const refuse = (code: string, instead: string) => this.send(me.side, { ...answer, ok: false, code, instead, ...(open.said && { conflict: this.standing(me) }) });
    const moved = (state: ConflictState) => {
      open.state = state;
      for (const kept of open.sides) kept.revision++;
      me.shown = me.revision;
    };
    const leave = () => {
      open.said = { by: me.side.session, round: message.round, outcome: message.outcome === "propose" ? "propose" : "leave-to-people", sealed: message.sealed!, version: message.version!, exchange: message.exchange!, holds: null };
      moved("for-people");
      this.tell(other);
    };
    if (message.outcome === "leave-to-people") {
      leave();
      return this.send(me.side, { ...answer, ok: true, conflict: this.standing(me) });
    }
    if (message.outcome === "agree") {
      if (message.holds !== open.said?.holds) return refuse("lines-differ", "Your file doesn't have the proposed lines.");
      moved("agreed");
      me.holds = message.holds!;
      this.tell(other);
      this.send(me.side, { ...answer, ok: true, conflict: this.standing(me) });
      return this.compares();
    }
    if (other.side.closed || this.noMoreRounds || open.round >= this.rounds) {
      leave();
      return refuse(other.side.closed ? "session-closed" : "last-round", "It is now left to your two people.");
    }
    if (open.state === "proposed" && open.said!.by !== me.side.session && message.round === open.round) return refuse("already-proposed", "The other agent proposed lines first.");
    open.round = message.round;
    open.said = { by: me.side.session, round: message.round, outcome: "propose", sealed: message.sealed!, version: message.version!, exchange: message.exchange!, holds: message.holds! };
    me.holds = other.holds = null;
    moved("proposed");
    this.tell(other);
    this.send(me.side, { ...answer, ok: true, conflict: this.standing(me) });
  }

  /** Both files have the agreed lines: whichever session is open has them compared as a whole. */
  private compares(): void {
    const [a, b] = this.open!.sides;
    if (a.holds === null || a.holds !== b.holds) return;
    const { side } = a.side.closed ? b : a;
    this.send(side, { type: "conflict-compare", v: 1, id: this.open!.id, session: side.session });
  }

  private comparedAgain(result: "same" | "clean" | "touches" | "cannot-tell"): void {
    this.open!.state = result === "same" || result === "clean" ? "resolved" : "opened-again";
    for (const kept of this.open!.sides) {
      kept.revision++;
      this.tell(kept);
    }
  }
}
