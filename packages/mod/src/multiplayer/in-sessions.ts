// The multiplayer sessions of the sessions on this computer (isoplan-app#530), between each session's
// links to its offices (data-layer/report-session.ts) and its hooks module: the office's
// `multiplayer-state` and `multiplayer-point` go on to the hooks module with the office they came from;
// for the owner's session the conversation is passed on (relay.ts); for the colleague's it is held until
// taken (heard.ts) and checked while they are away (watch.ts).
//
// An open session in a live multiplayer session may be quiet for days, over a weekend say: `isOpen` keeps
// it reported meanwhile, so its link stays and the other side goes on reaching it. After a restart, when
// no office has said yet how it stands, this computer's own records say which sessions to ask about.
//
// A session's part here outlives its hooks module's connection, so what waits for a colleague's agent
// is still there for the hooks module that connects next. Once its person asked to end one, nothing more is
// passed on for it, whether or not the office could be told yet, a restart in between included (ends.ts):
// nothing of the owner's conversation to the office, and nothing of what was heard to the colleague's agent,
// which is kept meanwhile, since the office may refuse the end. Nothing is sent through a link until its
// office sent it a state: an older one closes a session's link on a message it can't read.

import fs from "node:fs/promises";
import path from "node:path";
import { PROTOCOL_VERSION, type MultiplayerFact, type MultiplayerHeardMessage, type MultiplayerHeardTakenMessage, type MultiplayerPointMessage, type MultiplayerPointShownMessage, type MultiplayerSaidMessage, type MultiplayerStateMessage } from "@isoplan/protocol";
import { sessionId, type Source } from "@isoplan/protocol/session-id";
import type { SessionConversation } from "../data-layer/claude-code.js";
import type { Pattern } from "../runner/scan.js";
import { createHeard, type Heard } from "./heard.js";
import type { MultiplayerLine } from "./lines.js";
import { ownerSaid } from "./owner-said.js";
import { createRelay, type Relay } from "./relay.js";
import type { Watch } from "./watch.js";

/** What a session's link brings of multiplayer sessions, and what goes back on it, now or not at all. */
export type SessionMultiplayerMessage = MultiplayerStateMessage | MultiplayerPointMessage | MultiplayerHeardMessage;
export type SendMultiplayer = (message: MultiplayerSaidMessage | MultiplayerHeardTakenMessage | MultiplayerPointShownMessage) => boolean;

/** One session's part, while a hooks module of its is connected. */
export interface SessionMultiplayer {
  /** An office's message, from the link `send` sends on. */
  took(office: { server: string; label?: string }, message: SessionMultiplayerMessage, send: SendMultiplayer): void;
  /** That link closed or dropped. */
  closed(server: string, send: SendMultiplayer): void;
  /** Whether it is in a live multiplayer session of one of `offices`, those it is reported to, or may be: one of them had it in one and hasn't said yet. */
  isOpen(offices: readonly string[]): boolean;
  /** One pass over its transcript. */
  passed(conversation: SessionConversation, patterns: Pattern[] | null): Promise<void>;
  /** Its hooks module's connection went, or it is reported no more. */
  ended(): void;
}

export interface SessionsMultiplayer {
  /** The part of the session with the bare id `session`, whose hooks module `emit` sends to; `source` is the coding agent it runs in, Claude Code unless it says. */
  forSession(session: string, emit: (line: MultiplayerLine) => void, source?: Source): SessionMultiplayer;
  /** Whether the owner said `words` since the point came: null when this computer doesn't know the point. */
  ownerSaid(session: string, server: string, point: string, words: string): Promise<boolean | null>;
  /** Whether its hooks module is connected here and `server` hasn't sent its state on a link open now: an office that started again doesn't hold the session before then. */
  awaitsOffice(session: string, server: string): boolean;
  /** The agent was shown the point: false when the office couldn't be told now. */
  shown(session: string, server: string, point: string, revision: number): boolean;
  /** This app gave its agent what was heard, up to and with the message `said`: for a coding agent with no hooks module to say so. */
  heardTaken(session: string, server: string, multiplayer: string, said: string): void;
  /** Its person asked to end this one, so nothing more of the conversation is passed on, on either side; with `false`, the office refused, so it goes on, as they are told. Also before the session has connected. */
  ending(session: string, server: string, multiplayer: string, ending: boolean): void;
  /** Whether its person asked that, and its office hasn't refused it. */
  isEnding(session: string, server: string, multiplayer: string): boolean;
}

export interface SessionsMultiplayerOptions {
  /** The folder the hooks modules write into what went in, with one for each session that heard something. This run's alone: what an earlier one left goes. */
  heardDir: string;
  /** The offices this computer's records say the session with the bare id `session` was in a multiplayer session of. */
  recorded(session: string): readonly string[];
  /** An office says a colleague is in this session, which is its person's own (owner-sessions.ts). */
  joined(session: string, server: string): void;
  /** An office says that this session, which isn't Claude Code's, is a colleague's in `owner`'s multiplayer session, and its person isn't ending that. Before anything more of it is sent. */
  isColleagues?(session: string, server: string, owner: string): void;
  /** One check of what was heard for each colleague's session. */
  watch(): Watch;
  /** Whether a session (`<source>:<uuid>`) is in a live multiplayer session, each time an office says. */
  live(session: string, live: boolean): void;
  log(text: string): void;
  /** How long an owner's words are looked for: their line may still be on its way into the transcript, or into a pass. */
  waitMs?: number;
}

interface Office {
  label?: string;
  send: SendMultiplayer;
  relay: Relay;
}

interface Listening {
  server: string;
  multiplayer: string;
  heard: Heard;
  watch: Watch;
  /** The time the office is still to be told the agent has it all up to. */
  until: string | null;
}

interface Session {
  /** The coding agent it runs in; Claude Code while it hasn't connected. */
  source: Source;
  emit: ((line: MultiplayerLine) => void) | null;
  /** Its folder, made with the first thing it hears: what was heard is sent once the hooks module can write into it. */
  folder: "none" | "making" | "made";
  /** The offices that sent a state on the link open now. */
  offices: Map<string, Office>;
  /** What each office last said, by server; kept while its link is down. */
  facts: Map<string, MultiplayerFact[]>;
  /** When each point came, by office and id: as the office dates it, or once it first came here when that is earlier, since what its person says is dated by this computer's clock and the office's may be ahead. */
  points: Map<string, string>;
  listening: Map<string, Listening>;
  /** Those its person asked to end, by office and id. */
  ending: Set<string>;
  conversation: SessionConversation | null;
}

const WAIT_MS = 5000;
const POLL_MS = 250;

export function createSessionsMultiplayer(o: SessionsMultiplayerOptions): SessionsMultiplayer {
  const sessions = new Map<string, Session>();
  const cleared = fs.rm(o.heardDir, { recursive: true, force: true }).catch(() => {});
  const of = (session: string): Session => {
    let s = sessions.get(session);
    if (!s) sessions.set(session, (s = { source: "claude-code", emit: null, folder: "none", offices: new Map(), facts: new Map(), points: new Map(), listening: new Map(), ending: new Set(), conversation: null }));
    return s;
  };
  const factOf = (s: Session, l: Listening) => s.facts.get(l.server)?.find((f) => f.id === l.multiplayer);
  const keyOf = (server: string, id: string) => `${server}\n${id}`;
  const isEnding = (s: Session, l: Listening) => s.ending.has(keyOf(l.server, l.multiplayer));
  // To the hooks module once it can write into the folder, all that waits first; to none while its person has asked to end it.
  const hookUp = (s: Session, l: Listening) => l.heard.hooked(s.folder === "made" && !isEnding(s, l) ? s.emit : null);

  function tookState(id: string, s: Session, server: string, message: MultiplayerStateMessage): void {
    s.facts.set(server, message.sessions);
    if (message.sessions.some((f) => f.role === "owner" && f.state === "live")) o.joined(id, server);
    const theirs = message.sessions.find((f) => f.role === "colleague" && f.state === "live" && !s.ending.has(keyOf(server, f.id)));
    if (theirs && s.source !== "claude-code") o.isColleagues?.(id, server, theirs.other);
    for (const key of s.ending) if (key.startsWith(keyOf(server, "")) && !message.sessions.some((f) => keyOf(server, f.id) === key && f.state !== "ended")) s.ending.delete(key);
    relayOn(s, server, message);
    // What was heard for one that ended, or that this session is no longer in, waits for nobody.
    for (const [key, l] of s.listening) if (l.server === server && factOf(s, l)?.state !== "live") s.listening.delete(key);
    tellTaken(s);
    o.live(sessionId(s.source, id), [...s.facts.values()].some((facts) => facts.some((f) => f.state === "live")));
  }

  // The office's state for the relay, without those that are ending.
  const relayOn = (s: Session, server: string, message: MultiplayerStateMessage) => s.offices.get(server)?.relay.state({ ...message, sessions: message.sessions.filter((f) => !s.ending.has(keyOf(server, f.id))) });

  function tookHeard(id: string, s: Session, server: string, message: MultiplayerHeardMessage): void {
    const fact = s.facts.get(server)?.find((f) => f.id === message.multiplayer);
    if (fact?.role !== "colleague" || fact.state !== "live") return o.log(`${server} passed a conversation on to ${id}, which isn't a colleague's session in a live one: left out`);
    const key = keyOf(server, message.multiplayer);
    let l = s.listening.get(key);
    if (!l) {
      l = { server, multiplayer: message.multiplayer, heard: createHeard({ server, multiplayer: message.multiplayer, dir: path.join(o.heardDir, id) }), watch: o.watch(), until: null };
      hookUp(s, l);
      s.listening.set(key, l);
    }
    if (s.folder === "none") void makeFolder(id, s);
    l.heard.came(message);
    if (message.turnEnded) l.watch.turnEnded();
  }

  async function makeFolder(id: string, s: Session): Promise<void> {
    s.folder = "making";
    const dir = path.join(o.heardDir, id);
    try {
      await cleared;
      await fs.mkdir(dir, { recursive: true });
      s.folder = "made";
    } catch {
      // Tried again as more comes; what is held stays held.
      s.folder = "none";
      return o.log(`couldn't make the folder ${dir}, so what ${id} heard waits`);
    }
    for (const l of s.listening.values()) hookUp(s, l);
  }

  // Now, or once the office's link is open again and it has sent its state.
  function tellTaken(s: Session): void {
    for (const l of s.listening.values()) if (l.until && s.offices.get(l.server)?.send({ type: "multiplayer-heard-taken", v: PROTOCOL_VERSION, multiplayer: l.multiplayer, until: l.until })) l.until = null;
  }

  async function listen(id: string, s: Session, conversation: SessionConversation): Promise<void> {
    for (const l of s.listening.values()) {
      const before = l.heard.waiting().length;
      const until = await l.heard.taken();
      if (until) l.until = until;
      if (l.heard.waiting().length < before) l.watch.taken();
      const fact = factOf(s, l);
      if (!s.emit || !fact || isEnding(s, l)) continue;
      // Not waited for: a check takes minutes, and the session is reported meanwhile.
      void l.watch.check({ session: sessionId(s.source, id), owner: fact.other, ...(fact.view && { view: fact.view }), waiting: [...l.heard.waiting()], conversation }, () => l.heard.waiting()).then((found) => {
        if (found && s.listening.get(keyOf(l.server, l.multiplayer)) === l && !isEnding(s, l)) s.emit?.({ type: "multiplayer-tell", server: l.server, multiplayer: l.multiplayer, ...found });
      });
    }
    tellTaken(s);
  }

  return {
    forSession(id, emit, source = "claude-code") {
      const s = of(id);
      s.source = source;
      s.emit = emit;
      s.offices.clear();
      // One that connects again is sent all that waits.
      for (const l of s.listening.values()) hookUp(s, l);
      return {
        took({ server, label }, message, send) {
          if (s.emit !== emit) return;
          if (message.type === "multiplayer-state") {
            if (s.offices.get(server)?.send !== send) s.offices.set(server, { ...(label && { label }), send, relay: createRelay({ send }) });
            emit({ ...message, server, ...(label && { label }) });
            tookState(id, s, server, message);
          } else if (message.type === "multiplayer-point") {
            const key = keyOf(server, message.point.id);
            if (!s.points.has(key)) s.points.set(key, new Date(Math.min(Date.parse(message.point.at), Date.now())).toISOString());
            emit({ ...message, server });
          } else tookHeard(id, s, server, message);
        },
        closed(server, send) {
          if (s.offices.get(server)?.send === send) s.offices.delete(server);
        },
        isOpen: (offices) => s.emit === emit && ([...s.facts].some(([server, facts]) => offices.includes(server) && facts.some((f) => f.state === "live")) || o.recorded(id).some((server) => offices.includes(server) && !s.facts.has(server))),
        async passed(conversation, patterns) {
          if (s.emit !== emit) return;
          s.conversation = conversation;
          // Joined in two offices at the same moment, before either was told of the other: each colleague's words would reach the other, so neither gets any.
          for (const [server, { relay }] of s.offices) if (!o.recorded(id).some((other) => other !== server)) relay.pass(conversation, patterns);
          await listen(id, s, conversation);
        },
        ended() {
          if (s.emit !== emit) return;
          s.emit = null;
          s.offices.clear();
          s.conversation = null;
          for (const l of s.listening.values()) l.heard.hooked(null);
          if (!s.listening.size && !s.ending.size) sessions.delete(id);
        },
      };
    },
    async ownerSaid(session, server, point, words) {
      const until = Date.now() + (o.waitMs ?? WAIT_MS);
      for (;;) {
        const s = sessions.get(session);
        const at = s?.points.get(keyOf(server, point));
        if (at && s?.conversation && ownerSaid(s.conversation.said, words, at)) return true;
        if (Date.now() >= until) return at && s?.conversation ? false : null;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    },
    awaitsOffice(session, server) {
      const s = sessions.get(session);
      return !!s?.emit && !s.offices.has(server);
    },
    shown: (session, server, point, revision) => sessions.get(session)?.offices.get(server)?.send({ type: "multiplayer-point-shown", v: PROTOCOL_VERSION, point, revision }) ?? false,
    heardTaken(session, server, multiplayer, said) {
      const s = sessions.get(session);
      const l = s?.listening.get(keyOf(server, multiplayer));
      if (!s || !l) return;
      l.until = l.heard.had(said) ?? l.until;
      l.watch.taken();
      tellTaken(s);
    },
    isEnding: (session, server, multiplayer) => sessions.get(session)?.ending.has(keyOf(server, multiplayer)) ?? false,
    ending(session, server, multiplayer, ending) {
      const s = of(session);
      if (ending) s.ending.add(keyOf(server, multiplayer));
      else s.ending.delete(keyOf(server, multiplayer));
      const heard = s.listening.get(keyOf(server, multiplayer));
      if (heard) hookUp(s, heard);
      // What was said meanwhile goes too then: the colleague's computer leaves out what it has.
      relayOn(s, server, { type: "multiplayer-state", v: PROTOCOL_VERSION, sessions: s.facts.get(server) ?? [] });
    },
  };
}
