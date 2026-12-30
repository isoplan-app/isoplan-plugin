// The notes the office has for a coding agent whose hooks tell the runner of it (isoplan-app#489): that
// someone else changed the file it just changed, that a question it asked the earlier session has a late
// reply, that a handover of its person's was rejected, what is said in its multiplayer session. A hooks
// module inside Claude Code keeps its own (hooks/register.ts); these keep to the same rules: a note goes to
// the agent it is for and no other, once, whole, and only the session's lead is ever started for one.
//
// All that goes into the agent goes with the answer to one of its hooks, no more with one than the agent
// keeps whole (`maxBytes`): the rest goes with the next, and a note longer than that in parts.
// - with its next tool call's answer, unseen by the person;
// - at the end of the lead's turn, which goes on: the person sees what the agent is told there, so that
//   is a plain sentence, and the note follows with the next tool call, or from the tool the agent asks
//   for it with (`take`). One that is that sentence and no more has been told by it. A late reply waits
//   for the turn to end (`holds: false`): the agent has no tool to ask for it with;
// - while the lead has nothing to do, with a prompt: that same sentence is queued as the session's next
//   prompt, and the note follows as it comes back. The prompt coming back is the only sign it went in;
//   that it could be queued says nothing. What comes until then goes in with it: a sentence of its own
//   would start another turn, for something that was over by then.
// A quiet note (one with no sentence) goes only with a tool call's answer or a prompt, after the others.
//
// It queues only for a session that is open on a screen now: in one that was just closed the sentence
// would start a turn that nobody sees, or wait in the agent and start one the next time the session is
// opened. Only a footer read since the note came, and since the turn ended, shows that it is, so an idle
// session is looked at as its footer is read; one whose footer isn't Isoplan's is asked whether its window
// is open (agent-sessions.ts). After the person stops a turn it waits for them; not after one that ended
// as they opened a menu of Isoplan's, or did anything else of Isoplan's, while the agent worked, nor for
// what they did themselves since, on the office's floor (`fromItsPerson`).
// A turn whose end was never told, since its last model call failed or its Stop was lost, is over once the
// lead shows as idle, unless the footer says that it goes on.
// An agent that was held and ended without looking hasn't had the note: it is started for it then, once,
// as any other that has nothing to do.

import { randomUUID } from "node:crypto";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import type { AgentSessions } from "../data-layer/agent-events/sessions.js";
import { leadWorking } from "../data-layer/agent-events/session-facts.js";
import { firstTime, leadOf, type WaitingNote } from "../data-layer/agent-events/session-state.js";
import type { Config } from "../data-layer/config.js";
import type { AgentAnswerToGive } from "../pipe/pipe.js";
import { textsThatFit, type PartWords } from "../texts-that-fit.js";

export interface AgentNotesOptions {
  sessions: Pick<AgentSessions, "state" | "notes" | "keepNotes">;
  config: () => Promise<Pick<Config, "footerFreshSeconds" | "lightsOffHours" | "stalledMinutes" | "failedCallSeconds" | "codexQueueAgainSeconds">>;
  /** Queues `line` as the session's next prompt; false when it couldn't be. */
  queue(session: string, line: string): Promise<boolean>;
  /** What the agent is told when a queued line comes back with no note left to give. */
  nothingLeft: () => Promise<string>;
  /** What the agent is told of a note that goes in parts. */
  parts: () => Promise<PartWords>;
  /** The most that goes with a tool call's answer, and with a prompt's, in bytes of UTF-8. */
  maxBytes: { tool: number; prompt: number };
  now?: () => number;
}

/** What the key of a note about a conflict begins with (conflicts-in-codex.ts). */
export const CONFLICT_KEY = "conflict:";

/** What a note says and when (WaitingNote says each). */
export type NoteToAdd = Pick<WaitingNote, "line" | "text" | "heading" | "key" | "starts" | "holds" | "fromItsPerson" | "isNeverSaved" | "mayComeAgain"> & {
  /** It is given to nobody until it is added again without this, or Isoplan's app has started again. */
  isHeldBack?: true;
};

export interface AgentNotes {
  /**
   * A note for the agent `agent` (its bare id) of `session`; one with the key of a note that waits, or was told, isn't added again.
   * `had` is called once the agent has all of it, at once when it had it already. Whoever gives a note
   * again, as an office does until it is told, is called each time: Isoplan's app starting again forgets the call.
   */
  add(session: string, agent: string, note: NoteToAdd, had?: () => void): Promise<void>;
  /** Takes back the session's notes whose key `isIt` says yes to: the agent is told them no more. */
  drop(session: string, isIt: (key: string) => boolean): Promise<void>;
  /** What goes back with this event: nothing, a note, or on a Stop a sentence to go on with. Ask before the event is taken in. */
  answer(event: AgentEvent): Promise<AgentAnswerToGive>;
  /** The notes that `agent` was asked to look at, or would be, for a tool of Isoplan's that it asks for them with; no quiet ones. */
  take(session: string, agent: string): Promise<AgentAnswerToGive>;
  /** Whether anything waits that the session's lead, with nothing to do now, would be started for in a session on a screen. */
  isToWake(session: string): Promise<boolean>;
  /** The session was on a screen at `seenAt` (ms): what waits for its lead is queued for, if it may be. */
  wake(session: string, seenAt: number): Promise<void>;
}

const MAX_QUEUED = 20;
/** The longest a queued sentence may take to come back, once the agent has nothing to do: Codex looks for one every ten seconds. */
const COMES_BACK_MS = 30_000;

/** Whether the sentence is all there is to it. */
const isWhole = (note: WaitingNote) => note.text === note.line;
const isQuiet = (note: WaitingNote) => note.line === null;
/** The sentences of `notes`, each once. */
const linesOf = (notes: WaitingNote[]) => [...new Set(notes.map((n) => n.line))].join("\n");

export function createAgentNotes({ sessions, config, queue, nothingLeft, parts, maxBytes, now = Date.now }: AgentNotesOptions): AgentNotes {
  // On their way to the agent now: another hook of it meanwhile doesn't carry them too.
  const going = new Set<string>();
  const heldBack = new Set<string>();
  const queueing = new Set<string>();
  /** When a sentence was last queued for a session, until it came back. */
  const queuedAt = new Map<string, number>();
  /** When a session's last prompt came. Until its turn is taken in the lead still looks idle, and what waits is on its way with it. */
  const promptAt = new Map<string, number>();
  // Those it couldn't be started for, by note: how often, and when last. Codex refuses at times what it takes a
  // moment later, as while its background server is slow, so each is tried again: a few times, not at each footer.
  const notQueued = new Map<string, { times: number; at: number }>();
  // Who hears that the agent has a note, by the note.
  const hearing = new Map<string, () => void>();

  const waitingFor = (session: string, agent: string): WaitingNote[] => sessions.notes(session).waiting.filter((n) => n.agent === agent && !going.has(n.id) && !heldBack.has(n.id));
  const keep = (session: string, change: (note: WaitingNote) => WaitingNote | null, queued = sessions.notes(session).queued) =>
    sessions.keepNotes(session, { ...sessions.notes(session), waiting: sessions.notes(session).waiting.flatMap((n) => change(n) ?? []), queued });

  /** The agent has `notes` now, and of `begun` all but `rest`. */
  async function told(session: string, notes: WaitingNote[], begun?: WaitingNote, rest?: string): Promise<void> {
    const { waiting, queued, told: before = [] } = sessions.notes(session);
    const ids = new Set(notes.map((n) => n.id));
    const keys = [...before];
    for (const { key, mayComeAgain } of notes) if (key !== undefined && !mayComeAgain) firstTime(keys, key);
    // Asked to look once more for what is left.
    const left = waiting.filter((n) => !ids.has(n.id)).map((n) => (n.id === begun?.id ? { ...n, text: rest!, asked: null } : n));
    await sessions.keepNotes(session, { waiting: left, queued, ...(keys.length && { told: keys }) });
    for (const id of ids) {
      hearing.get(id)?.();
      hearing.delete(id);
    }
  }

  /** As many of `notes` as go in `max` bytes, the quiet ones last. */
  async function give(session: string, notes: WaitingNote[], max: number): Promise<AgentAnswerToGive> {
    if (!notes.length) return {};
    for (const { id } of notes) going.add(id);
    const letGo = (those: WaitingNote[]) => {
      for (const { id } of those) going.delete(id);
    };
    try {
      const inOrder = [...notes.filter((n) => !isQuiet(n)), ...notes.filter(isQuiet)];
      const { context, whole, rest } = textsThatFit(inOrder, max, await parts());
      const given = inOrder.slice(0, whole);
      const begun = rest === null ? undefined : inOrder[whole];
      letGo(inOrder.slice(begun ? whole + 1 : whole));
      return {
        context,
        async shown(written) {
          if (written) await told(session, given, begun, rest ?? undefined);
          letGo(begun ? [...given, begun] : given);
        },
      };
    } catch (err) {
      letGo(notes);
      throw err;
    }
  }

  function isLeft({ id }: WaitingNote, again: number[]): boolean {
    const failed = notQueued.get(id);
    return failed !== undefined && !(now() - failed.at >= (again[failed.times - 1] ?? Infinity) * 1000);
  }

  /** What the lead would be started for, and since when it could be; null when nothing, or not now. */
  function toWakeFor(session: string, limits: Awaited<ReturnType<typeof config>>): { isAsked: WaitingNote[]; since: number } | null {
    const state = sessions.state(session);
    if (!state || queueing.has(session)) return null;
    const { turn } = leadOf(state);
    const isOver = turn.open ? !leadWorking(state, now(), limits) && state.ready?.is !== false : turn.closedBy !== null;
    const isStopped = !turn.open && turn.closedBy === "interrupt";
    const last = queuedAt.get(session);
    if (last !== undefined && now() - Math.max(last, turn.closedAt) < COMES_BACK_MS) return null;
    const came = promptAt.get(session) ?? 0;
    if (Math.max(turn.openedAt, turn.closedAt) < came && now() - came < COMES_BACK_MS) return null;
    const isAsked = waitingFor(session, session).filter((n) => !isQuiet(n) && n.asked !== "queued" && n.starts !== false && !isLeft(n, limits.codexQueueAgainSeconds) && (!isStopped || n.fromItsPerson));
    return isOver && isAsked.length ? { isAsked, since: Math.max(turn.closedAt, ...isAsked.map((n) => n.at)) } : null;
  }

  async function wake(session: string, seenAt: number): Promise<void> {
    const limits = await config();
    const { isAsked, since } = toWakeFor(session, limits) ?? {};
    if (!isAsked || seenAt < since! || now() - seenAt > limits.footerFreshSeconds * 1000) return;
    queueing.add(session);
    try {
      const line = isAsked[0]!.line!;
      const ids = new Set(isAsked.map((n) => n.id));
      const mark = (asked: WaitingNote["asked"]) => (n: WaitingNote) => (ids.has(n.id) ? { ...n, asked } : n);
      // Before it is queued: it may come back as a prompt before the command that queued it has ended.
      await keep(session, mark("queued"), [...sessions.notes(session).queued.filter((l) => l !== line), line].slice(-MAX_QUEUED));
      queuedAt.set(session, now());
      if (await queue(session, line)) return;
      queuedAt.delete(session);
      for (const id of ids) notQueued.set(id, { times: (notQueued.get(id)?.times ?? 0) + 1, at: now() });
      // The note waits for the next try, and for the agent's next tool call or prompt, or the end of its next turn.
      await keep(session, mark(null), sessions.notes(session).queued.filter((l) => l !== line));
    } finally {
      queueing.delete(session);
    }
  }

  return {
    async add(session, agent, { isHeldBack, ...note }, had) {
      const { waiting, told: before, ...rest } = sessions.notes(session);
      if (note.key !== undefined && before?.includes(note.key)) return had?.();
      const same = waiting.find((n) => n.agent === agent && (n.key === undefined || note.key === undefined ? n.text === note.text : n.key === note.key));
      const id = same?.id ?? randomUUID();
      if (had) hearing.set(id, had);
      if (isHeldBack) heldBack.add(id);
      else heldBack.delete(id);
      if (!same) await sessions.keepNotes(session, { ...rest, ...(before && { told: before }), waiting: [...waiting, { id, agent, ...note, at: now(), asked: null }] });
    },
    async drop(session, isIt) {
      const isDropped = ({ key }: WaitingNote) => key !== undefined && isIt(key);
      const dropped = sessions.notes(session).waiting.filter(isDropped);
      if (!dropped.length) return;
      await keep(session, (n) => (isDropped(n) ? null : n));
      // One on its way now may get there yet.
      for (const { id } of dropped) if (!going.has(id)) hearing.delete(id);
      for (const { id } of dropped) heldBack.delete(id);
    },
    async answer(event) {
      const { session, thread } = event;
      const isLead = thread === session;
      if (event.event === "PostToolUse") return give(session, waitingFor(session, thread), maxBytes.tool);
      if (event.event === "UserPromptSubmit" && isLead) {
        promptAt.set(session, event.at);
        // A conflict left from a session that was closed long ago says nothing true any more; a reply or a rejection still does.
        const since = now() - (await config()).lightsOffHours * 3600000;
        const isStale = (n: WaitingNote) => (n.key === undefined || n.key.startsWith(CONFLICT_KEY)) && n.at < since;
        if (sessions.notes(session).waiting.some(isStale)) await keep(session, (n) => (isStale(n) ? null : n));
        const prompt = event.data.prompt.trim();
        const { queued } = sessions.notes(session);
        const isQueued = queued.includes(prompt);
        const stillQueued = queued.filter((l) => l !== prompt);
        if (isQueued) queuedAt.delete(session);
        // The agent was started for all that waited then, and may be given only some of it now: it is started again for the rest.
        if (isQueued) await keep(session, (n) => (n.asked === "queued" && !stillQueued.length ? { ...n, asked: null } : n), stillQueued);
        const note = await give(session, waitingFor(session, session), maxBytes.prompt);
        return note.context || !isQueued ? note : { context: await nothingLeft() };
      }
      if (event.event === "Stop" && isLead && !event.data.stop_hook_active) {
        const notes = waitingFor(session, session).filter((n) => !isQuiet(n) && n.asked === null && n.holds !== false);
        if (!notes.length) return {};
        const ids = new Set(notes.map((n) => n.id));
        await keep(session, (n) => (ids.has(n.id) ? { ...n, asked: "held" } : n));
        return {
          hold: linesOf(notes),
          shown: async (written) => {
            if (!written) await keep(session, (n) => (ids.has(n.id) ? { ...n, asked: null } : n));
            else if (notes.some(isWhole)) await told(session, notes.filter(isWhole));
          },
        };
      }
      return {};
    },
    take: (session, agent) =>
      give(
        session,
        waitingFor(session, agent).filter((n) => !isQuiet(n)),
        maxBytes.tool,
      ),
    isToWake: async (session) => toWakeFor(session, await config()) !== null,
    wake,
  };
}
