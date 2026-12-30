// Passing the owner's conversation on, on the owner's computer (isoplan-app#530): what the owner and their
// agent say to each other goes to the office, which hands it to the colleague's session and keeps none
// of it. One relay serves one session's link to one office, and holds only what that link was told, so
// a link that opens again starts again from the state the office sends on it.
//
// - Only for a multiplayer session whose state says this session is the owner's, it is live, and the
//   colleague's session is listening. A state that stops saying so stops it at once.
// - Never anything from before it went live. The office says how long ago that was, and this computer
//   counts it back on its own clock, by which the transcript's times are written.
// - Each message is checked for secrets whole, before it is cut to the longest one that goes. One that
//   matches goes as `withheld`, with no text, and so does every one while the patterns can't be read.
// - It goes on the live link or not at all: what a dropped link lost is asked for again (`passOn`).

import { MAX_MULTIPLAYER_SAID, MAX_MULTIPLAYER_SAID_LENGTH, MAX_MULTIPLAYER_SAID_TOTAL, PROTOCOL_VERSION, type MultiplayerSaid, type MultiplayerSaidMessage, type MultiplayerStateMessage } from "@isoplan/protocol";
import type { SessionConversation } from "../data-layer/claude-code.js";
import { scan, type Pattern } from "../runner/scan.js";
import type { Spoken } from "./conversation.js";

export interface Relay {
  /** The office's state, the whole of it each time. */
  state(message: MultiplayerStateMessage): void;
  /** One pass over the session's transcript: what is new goes, checked against `patterns`. */
  pass(conversation: SessionConversation, patterns: Pattern[] | null): void;
}

// One multiplayer session's conversation, as it is passed on.
interface Stream {
  /** Only what was said after this (ms) goes, on its first pass; null to begin where it went live. */
  from: number | null;
  /** Its first pass has been. */
  begun: boolean;
  /** What went, or lies before `from`, by id. */
  done: Set<string>;
  /** The newest message its last pass saw. */
  last: string | null;
  missingUntil: number | null;
  /** Some before the next ones couldn't be sent. */
  missed: boolean;
  /** The office is to be told once the turn ends. */
  turn: boolean;
}

export function createRelay({ send, now = Date.now }: { send: (message: MultiplayerSaidMessage) => boolean; now?: () => number }): Relay {
  const streams = new Map<string, Stream>();
  // When each went live, on this computer's clock: the earliest reckoning, as each is late by its message's way here and never early.
  const liveAt = new Map<string, number>();

  return {
    state(message) {
      const on = message.sessions.filter((s) => s.role === "owner" && s.state === "live" && s.listening);
      for (const id of streams.keys()) if (!on.some((s) => s.id === id)) streams.delete(id);
      for (const s of on) {
        liveAt.set(s.id, Math.min(liveAt.get(s.id) ?? Infinity, now() - (s.liveSeconds ?? 0) * 1000));
        if (streams.has(s.id) && !s.passOn) continue;
        streams.set(s.id, { from: s.passOn?.from ? Date.parse(s.passOn.from) : null, begun: false, done: new Set(), last: null, missingUntil: null, missed: false, turn: false });
      }
    },
    pass(conversation, patterns) {
      for (const [id, stream] of streams) passOne(id, stream, conversation, patterns);
    },
  };

  function passOne(id: string, stream: Stream, { said, missingUntil, turnOpen, isRead }: SessionConversation, patterns: Pattern[] | null): void {
    const live = liveAt.get(id)!;
    // Not read yet, there is nothing to find the beginning in; what is there is new.
    if (!stream.begun && isRead !== false) {
      stream.begun = true;
      // By place, not by time alone: lines aren't always written in the order of their times.
      const from = stream.from;
      const first = from === null ? 0 : said.findIndex((s) => Date.parse(s.at) > from);
      for (const s of first < 0 ? said : said.slice(0, first)) stream.done.add(s.id);
      if (missingUntil !== null && (from !== null && from >= live ? missingUntil > from : missingUntil >= live)) stream.missed = true;
    } else if (stream.begun && missingUntil !== null && missingUntil !== stream.missingUntil && missingUntil >= live && !said.some((s) => s.id === stream.last)) {
      // Memory moved on past everything the last pass saw: some may have come and gone between the two.
      stream.missed = true;
    }
    stream.missingUntil = missingUntil;
    stream.last = said.at(-1)?.id ?? stream.last;
    const news = said.filter((s) => !stream.done.has(s.id) && Date.parse(s.at) >= live);
    if (turnOpen || news.length) stream.turn = true;
    const ended = stream.turn && !turnOpen;
    if (!news.length && !stream.missed && !ended) return;
    const batches = inBatches(news.map((s) => passedOn(s, patterns)));
    for (const [i, batch] of batches.entries()) {
      const turnEnded = ended && i === batches.length - 1;
      if (!send({ type: "multiplayer-said", v: PROTOCOL_VERSION, multiplayer: id, said: batch, ...(stream.missed && { missed: true as const }), ...(turnEnded && { turnEnded: true as const }) })) return;
      stream.missed = false;
      for (const s of batch) stream.done.add(s.id);
      if (turnEnded) stream.turn = false;
    }
    // Only what memory still holds can come up again.
    const held = new Set(said.map((s) => s.id));
    for (const done of stream.done) if (!held.has(done)) stream.done.delete(done);
  }
}

function passedOn({ id, from, at, text }: Spoken, patterns: Pattern[] | null): MultiplayerSaid {
  if (scan(text, patterns) !== null) return { id, from, at, withheld: true };
  if (text.length <= MAX_MULTIPLAYER_SAID_LENGTH) return { id, from, at, text };
  // Never half of a character kept as two.
  return { id, from, at, text: text.slice(0, MAX_MULTIPLAYER_SAID_LENGTH).replace(/[\uD800-\uDBFF]$/, ""), cut: true };
}

/** In the order said, none past the most messages or characters one message to the office holds; one empty batch for none. */
function inBatches(said: MultiplayerSaid[]): MultiplayerSaid[][] {
  const batches: MultiplayerSaid[][] = [[]];
  let chars = 0;
  for (const s of said) {
    const length = s.text?.length ?? 0;
    if (batches.at(-1)!.length === MAX_MULTIPLAYER_SAID || chars + length > MAX_MULTIPLAYER_SAID_TOTAL) {
      batches.push([]);
      chars = 0;
    }
    batches.at(-1)!.push(s);
    chars += length;
  }
  return batches;
}
