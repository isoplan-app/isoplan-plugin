// What the owner of a Codex session and its agent say to each other (isoplan-app#530), as multiplayer/
// conversation.ts reads it off a Claude Code session's transcript: for the colleague's session
// (multiplayer/relay.ts), and to check what the agent says the owner wants (multiplayer/owner-said.ts).
//
// Codex's hooks tell that something happened, and carry a prompt and a turn's last words alone. So an
// event is only the signal: the words, those between the agent's tool calls and before an Esc too, and an
// id for each, are read through Codex's own interface (codex/interface/session-reader.ts).
//
// - A read is made beside a pass and never waited for by it, so a session is reported as fast as ever.
// - Codex may have a message a moment after the hook for it. So one more read follows a little later, and
//   a turn isn't over here before its last words were read: that is when the colleague's side looks at it.
// - While Codex can't be asked, what the hooks told stands in. Once it can, those words keep the ids they
//   went out with, and what no hook told is there between them.
// - A prompt that a program queued isn't the owner's, a note of Isoplan's among them. What Codex doesn't
//   say who sent, or that it came from a window of its, is passed on as the owner's, but never proves what
//   they want.
//
// - Of an older session Codex keeps no times. What is in it as it is first read may be from before a
//   colleague joined, so none of that is ever sent; where they had joined by then, some is said to be missing.
//
// Nothing of it is written to disk: it is in memory for as long as somebody reads it here.

import { randomUUID } from "node:crypto";
import type { Said, SessionReader, Turn } from "../../codex/interface/session-reader.js";
import type { TypedBy } from "../../codex/prompt/typed-by.js";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { SessionConversation } from "../../data-layer/claude-code.js";
import { KEPT, type Spoken } from "../../multiplayer/conversation.js";
import { typedInCodex } from "./typed-in-codex.js";

export interface CodexConversation {
  /** A hook of the session's told of something. */
  heard(event: AgentEvent): void;
  /** What is known of it now, back to `since` (ms) at least where Codex has that; what was said meanwhile is asked for, and is in it at a later pass. `turn`: whether one is open, and at work. */
  read(turn: Pick<SessionConversation, "turnOpen" | "working">, since: number): SessionConversation;
}

export interface CodexConversationOptions {
  /** The session's bare id. */
  session: string;
  /** Codex's own file of the session, as its hooks last named it; null while none did, or for one that keeps none. */
  transcript(): string | null;
  newestTurns: SessionReader["newestTurns"];
  /** Who began a turn, by Codex's own transcript of the session (codex/prompt/typed-by.ts). */
  beganBy(transcript: string, turn: string): Promise<TypedBy>;
  log(text: string): void;
}

/** How many of the newest turns are read: more only until one that was read before, or what is wanted, is among them. */
const TURNS = [1, 5, 25, 100];
/** The read after the one an event asked for. */
const ONCE_MORE_MS = 2000;
/** How long the words a hook told are looked for. A prompt that another tool's hook kept never gets there. */
const LOOKED_FOR_MS = 10_000;
/** The wait after a read that failed. */
const RETRY_MS = 10_000;
/** A read of a long turn takes its time: no more than one part in so many goes to reading. */
const REST = 10;
/** A colleague who joined longer before the first read than this did so before anyone here looked. */
const JUST_JOINED_MS = 5000;

/** One that a hook told, for as long as Codex hasn't been read to have it too. */
type Message = Omit<Said, "at"> & { at: number; isStandIn?: true };
type Read = { id: string; said: Message[] };
type Told = Pick<Message, "by" | "text" | "at"> & { turn: string };

const plain = (text: string) => text.replace(/\s+/g, " ").trim();
const isSame = (a: Pick<Said, "by" | "text">, b: Pick<Said, "by" | "text">) => a.by === b.by && plain(a.text) === plain(b.text);
/** What Isoplan queues begins so, whether or not Codex says that a program sent it. */
const ISOPLANS = /^\s*Isoplan:/;

export function createCodexConversation({ session, transcript: transcriptNow, newestTurns, beganBy, log }: CodexConversationOptions): CodexConversation {
  let turns: Read[] = []; // oldest first
  let known: { said: Spoken[]; missingUntil: number | null } = { said: [], missingUntil: null };
  let missingUntil: number | null = null;
  let told: Told[] = [];
  const began = new Map<string, TypedBy>();
  const triedFor = new Set<string>();
  /** The id each message that stood in went out with, by Codex's. */
  const wentOutAs = new Map<string, string>();
  /** The newest turn the last read had, and when that began. */
  let newest: string | null = null;
  let readAt = 0;
  let isRead = false;
  let isWanted = true;
  let onceMoreAt: number | null = null;
  let notBefore = 0;
  let isReading = false;
  let problem: string | null = null;

  /** The newest turns back to one that was read before, or to `since`; `isAll` when none before them is missing. */
  async function readBack(since: number): Promise<{ turns: Turn[]; isAll: boolean } | { problem: string }> {
    for (const count of TURNS) {
      const read = await newestTurns(session, count);
      if ("problem" in read) return read;
      const isJoined = newest !== null && read.turns.some(({ id }) => id === newest);
      if (isJoined || !read.hasEarlier) return { turns: read.turns, isAll: true };
      const oldest = oldestIn(read.turns);
      if ((oldest !== null && oldest < since) || count === TURNS.at(-1)) return { turns: read.turns, isAll: false };
    }
    throw new Error("unreachable");
  }

  async function look(since: number): Promise<void> {
    isReading = true;
    isWanted = false;
    const startedAt = Date.now();
    if (onceMoreAt !== null && startedAt >= onceMoreAt) onceMoreAt = null;
    try {
      const read = await readBack(since);
      if ("problem" in read) {
        // The problem says nothing of what was said.
        if (problem === null) log(`what was said in session ${session} can't be read from Codex, so what its hooks tell goes on for now: ${read.problem}`);
        problem = read.problem;
        isWanted = true;
        notBefore = Date.now() + RETRY_MS;
        standIn();
      } else {
        problem = null;
        const isUndated = read.turns.some(({ said }) => said.some(({ at }) => at === null));
        take(read);
        if (!isRead && isUndated && since < startedAt - JUST_JOINED_MS) missingUntil = startedAt;
        isRead = true;
        readAt = startedAt;
        notBefore = Date.now() + (Date.now() - startedAt) * REST;
      }
      await askWho();
      put();
    } finally {
      isReading = false;
    }
  }

  function take({ turns: read, isAll }: { turns: Turn[]; isAll: boolean }): void {
    if (!isAll) missingUntil = Math.max(missingUntil ?? 0, oldestIn(read) ?? 0);
    const now = Date.now();
    const taken = read.map(({ id, said }): Read => {
      const before = turns.find((turn) => turn.id === id)?.said ?? [];
      const standing = before.filter((one) => one.isStandIn);
      let last = readAt;
      const messages = said.map((one): Message => {
        const stood = wentOutAs.has(one.id) ? -1 : standing.findIndex((other) => isSame(one, other));
        if (stood >= 0) wentOutAs.set(one.id, standing.splice(stood, 1)[0]!.id);
        const as = wentOutAs.get(one.id) ?? one.id;
        // One with no time of its own is no older than what was read before it, and may be no newer.
        last = Math.max(last, one.at ?? before.find((other) => other.id === as)?.at ?? last);
        return { ...one, id: as, at: one.at ?? before.find((other) => other.id === as)?.at ?? last };
      });
      const unread = [...messages];
      told = told.filter((one) => {
        const at = one.turn === id ? unread.findIndex((other) => isSame(one, other)) : -1;
        if (at >= 0) unread.splice(at, 1);
        return at < 0;
      });
      return { id, said: [...messages, ...standing.filter(({ at }) => now - at < LOOKED_FOR_MS)] };
    });
    const others = turns.filter(({ id }) => !read.some((turn) => turn.id === id));
    const isStanding = ({ said }: Read) => said.every((one) => one.isStandIn);
    turns = [...others.filter((turn) => !isStanding(turn)), ...taken, ...others.filter(isStanding)];
    newest = read.at(-1)?.id ?? newest;
  }

  /** Codex can't be asked: what its hooks told is all there is for now. */
  function standIn(): void {
    for (const { turn: id, ...one } of told.splice(0)) {
      let turn = turns.find((t) => t.id === id);
      if (!turn) turns.push((turn = { id, said: [] }));
      turn.said.push({ id: randomUUID(), ...one, isStandIn: true });
    }
  }

  /** Who sent the first prompt of each turn, where that isn't known; of the newest it may only not be written yet. */
  async function askWho(): Promise<void> {
    const transcript = transcriptNow();
    if (transcript === null) return;
    for (const { id, said } of turns) {
      const asked = `${transcript}\n${id}`;
      if (began.has(id) || (triedFor.has(asked) && id !== turns.at(-1)!.id) || !said.some(({ by }) => by === "person")) continue;
      triedFor.add(asked);
      const by = await beganBy(transcript, id);
      if (by !== "unknown") began.set(id, by);
    }
  }

  function put(): void {
    const said = turns.flatMap(spokenIn);
    const dropped = said.splice(0, Math.max(0, said.length - KEPT)).at(-1);
    if (dropped) {
      missingUntil = Math.max(missingUntil ?? 0, Date.parse(dropped.at));
      const first = turns.findIndex(({ said: messages }) => messages.some(({ id }) => said[0]!.id.startsWith(id)));
      turns = turns.slice(Math.max(0, first));
    }
    known = { said, missingUntil };
  }

  function spokenIn({ id: turn, said }: Read): Spoken[] {
    // Whatever a program sends has a turn of its own, so any later prompt in one is the person's.
    let by: TypedBy | null = began.get(turn) ?? "unknown";
    return said.flatMap(({ id, by: speaker, at, text, isUnsigned }): Spoken[] => {
      const when = new Date(at).toISOString();
      if (speaker === "agent") return text.trim() ? [{ id, from: "agent", at: when, text: text.trim() }] : [];
      const sent = by ?? (isUnsigned ? "unknown" : "person");
      by = null;
      if (sent === "program" || (sent === "unknown" && ISOPLANS.test(text))) return [];
      return typedInCodex(text).map((words, i, all) => ({ id: all.length === 1 ? id : `${id}:${i + 1}`, from: "owner", at: when, ...words, ...(sent === "unknown" && { isUnproven: true as const }) }));
    });
  }

  return {
    heard(event) {
      if (event.session !== session || event.thread !== session) return;
      const { at } = event;
      isWanted = true;
      onceMoreAt = Date.now() + ONCE_MORE_MS;
      if (event.event === "UserPromptSubmit") told.push({ turn: event.data.turn_id, by: "person", text: event.data.prompt, at });
      if (event.event === "Stop" && event.data.last_assistant_message?.trim()) told.push({ turn: event.data.turn_id, by: "agent", text: event.data.last_assistant_message, at });
    },
    read({ turnOpen, working }, since) {
      const now = Date.now();
      if (problem !== null && told.length) {
        standIn();
        put();
      }
      told = told.filter(({ at }) => now - at < LOOKED_FOR_MS);
      if (!isReading && now >= notBefore && (isWanted || told.length || (onceMoreAt !== null && now >= onceMoreAt)))
        void look(since).catch((err: Error) => log(`what was said in session ${session} couldn't be taken in: ${err.message}`));
      return { ...known, turnOpen: turnOpen || told.length > 0, working, ...(!isRead && { isRead }) };
    },
  };
}

const oldestIn = (turns: readonly Turn[]): number | null => turns.flatMap(({ said }) => said).find(({ at }) => at !== null)?.at ?? null;
