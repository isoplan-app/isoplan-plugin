// The notes the office has for a coding agent whose hooks tell the runner of it (isoplan-app#489): that
// someone else changed the file it just changed, that a question it asked the earlier session has a late
// reply, that a handover of its person's was rejected. A hooks module inside Claude Code keeps its own
// (hooks/register.ts); these keep to the same rules: a note goes to the agent it is for and no other,
// once, whole, and only the session's lead is ever started for one.
//
// All that goes into the agent goes with the answer to one of its hooks:
// - with its next tool call's answer, unseen by the person;
// - at the end of the lead's turn, which goes on: the person sees what the agent is told there, so that
//   is a plain sentence, and the note follows with the next tool call, or from the tool the agent asks
//   for it with (`take`). One that is that sentence and no more has been told by it. A late reply waits
//   for the turn to end: the agent has no tool to ask for it with;
// - while the lead has nothing to do, with a prompt: that same sentence is queued as the session's next
//   prompt, and the note follows as it comes back. The prompt coming back is the only sign it went in;
//   that it could be queued says nothing.
//
// It queues only for a session that is open on a screen now: in one that was just closed the sentence
// would start a turn that nobody sees, or wait in the agent and start one the next time the session is
// opened. Only a footer read since the note came, and since the turn ended, shows that it is, so an idle
// session is looked at as its footer is read; one whose footer isn't Isoplan's is asked whether its window
// is open (agent-sessions.ts). After the person stops a turn it waits for them; not after one that ended
// as they opened a menu of Isoplan's, or did anything else of Isoplan's, while the agent worked.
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

export interface AgentNotesOptions {
  sessions: Pick<AgentSessions, "state" | "notes" | "keepNotes">;
  config: () => Promise<Pick<Config, "footerFreshSeconds" | "lightsOffHours" | "stalledMinutes" | "failedCallSeconds">>;
  /** Queues `line` as the session's next prompt; false when it couldn't be. */
  queue(session: string, line: string): Promise<boolean>;
  /** What the agent is told when a queued line comes back with no note left to give. */
  nothingLeft: () => Promise<string>;
  /** The agent has a late reply now, for its office to be told; again each time that office says the same reply. */
  replyRead?: (session: string, reply: NonNullable<WaitingNote["reply"]>) => void;
  now?: () => number;
}

/** What a note says and when (WaitingNote says each). */
export type NoteToAdd = Pick<WaitingNote, "line" | "text" | "key" | "starts" | "reply">;

/** Notes taken for the agent: `shown` says whether they got there. Unless they did, they wait on. */
export interface TakenNotes {
  texts: string[];
  shown(written: boolean): Promise<void>;
}

export interface AgentNotes {
  /** A note for the agent `agent` (its bare id) of `session`. */
  add(session: string, agent: string, note: NoteToAdd): Promise<void>;
  /** What goes back with this event: nothing, a note, or on a Stop a sentence to go on with. Ask before the event is taken in. */
  answer(event: AgentEvent): Promise<AgentAnswerToGive>;
  /** The notes waiting for `agent`, for a tool of Isoplan's that it asks for them with. */
  take(session: string, agent: string): TakenNotes;
  /** Whether anything waits that the session's lead, with nothing to do now, would be started for in a session on a screen. */
  isToWake(session: string): Promise<boolean>;
  /** The session was on a screen at `seenAt` (ms): what waits for its lead is queued for, if it may be. */
  wake(session: string, seenAt: number): Promise<void>;
}

const MAX_QUEUED = 20;

/** Whether the sentence is all there is to it. */
const isWhole = (note: WaitingNote) => note.text === note.line;
/** The sentences of `notes`, each once. */
const linesOf = (notes: WaitingNote[]) => [...new Set(notes.map((n) => n.line))].join("\n");

export function createAgentNotes({ sessions, config, queue, nothingLeft, replyRead, now = Date.now }: AgentNotesOptions): AgentNotes {
  // On their way to the agent now: another hook of it meanwhile doesn't carry them too.
  const going = new Set<string>();
  const queueing = new Set<string>();
  // Those it couldn't be started for, by note: not tried again and again as its footer is read.
  const notQueued = new Set<string>();

  const waitingFor = (session: string, agent: string): WaitingNote[] => sessions.notes(session).waiting.filter((n) => n.agent === agent && !going.has(n.id));
  const keep = (session: string, change: (note: WaitingNote) => WaitingNote | null, queued = sessions.notes(session).queued) =>
    sessions.keepNotes(session, { ...sessions.notes(session), waiting: sessions.notes(session).waiting.flatMap((n) => change(n) ?? []), queued });

  /** The agent has `notes` now. */
  async function told(session: string, notes: WaitingNote[]): Promise<void> {
    const { waiting, queued, told: before = [] } = sessions.notes(session);
    const ids = new Set(notes.map((n) => n.id));
    const keys = [...before];
    for (const { key } of notes) if (key !== undefined) firstTime(keys, key);
    await sessions.keepNotes(session, { waiting: waiting.filter((n) => !ids.has(n.id)), queued, ...(keys.length && { told: keys }) });
    for (const { reply } of notes) if (reply) replyRead?.(session, reply);
  }

  const take = (session: string, agent: string): TakenNotes => {
    const notes = waitingFor(session, agent);
    const ids = new Set(notes.map((n) => n.id));
    for (const id of ids) going.add(id);
    return {
      texts: notes.map((n) => n.text),
      async shown(written) {
        if (written && ids.size) await told(session, notes);
        for (const id of ids) going.delete(id);
      },
    };
  };

  const given = (session: string, agent: string): AgentAnswerToGive => {
    const { texts, shown } = take(session, agent);
    return texts.length ? { context: texts.join("\n\n"), shown } : {};
  };

  /** What the lead would be started for, and since when it could be; null when nothing, or not now. */
  function toWakeFor(session: string, limits: Awaited<ReturnType<typeof config>>): { isAsked: WaitingNote[]; since: number } | null {
    const state = sessions.state(session);
    const isAsked = waitingFor(session, session).filter((n) => n.asked !== "queued" && n.starts !== false && !notQueued.has(n.id));
    if (!state || !isAsked.length || queueing.has(session)) return null;
    const { turn } = leadOf(state);
    const isOver = turn.open ? !leadWorking(state, now(), limits) && state.ready?.is !== false : turn.closedBy === "stop" || turn.closedBy === "isoplan";
    return isOver ? { isAsked, since: Math.max(turn.closedAt, ...isAsked.map((n) => n.at)) } : null;
  }

  async function wake(session: string, seenAt: number): Promise<void> {
    const limits = await config();
    const { isAsked, since } = toWakeFor(session, limits) ?? {};
    if (!isAsked || seenAt < since! || now() - seenAt > limits.footerFreshSeconds * 1000) return;
    queueing.add(session);
    try {
      const { line } = isAsked[0]!;
      const ids = new Set(isAsked.map((n) => n.id));
      const mark = (asked: WaitingNote["asked"]) => (n: WaitingNote) => (ids.has(n.id) ? { ...n, asked } : n);
      // Before it is queued: it may come back as a prompt before the command that queued it has ended.
      await keep(session, mark("queued"), [...sessions.notes(session).queued.filter((l) => l !== line), line].slice(-MAX_QUEUED));
      if (await queue(session, line)) return;
      for (const id of ids) notQueued.add(id);
      // The note waits for the agent's next tool call or prompt, or the end of its next turn.
      await keep(session, mark(null), sessions.notes(session).queued.filter((l) => l !== line));
    } finally {
      queueing.delete(session);
    }
  }

  return {
    async add(session, agent, note) {
      const { waiting, told: before, ...rest } = sessions.notes(session);
      if (note.key !== undefined && before?.includes(note.key)) return void (note.reply && replyRead?.(session, note.reply));
      if (waiting.some((n) => n.agent === agent && (n.text === note.text || (n.key !== undefined && n.key === note.key)))) return;
      await sessions.keepNotes(session, { ...rest, ...(before && { told: before }), waiting: [...waiting, { id: randomUUID(), agent, ...note, at: now(), asked: null }] });
    },
    async answer(event) {
      const { session, thread } = event;
      const isLead = thread === session;
      if (event.event === "PostToolUse") return given(session, thread);
      if (event.event === "UserPromptSubmit" && isLead) {
        // A conflict left from a session that was closed long ago says nothing true any more; a reply or a rejection still does.
        const since = now() - (await config()).lightsOffHours * 3600000;
        const isStale = (n: WaitingNote) => n.key === undefined && n.at < since;
        if (sessions.notes(session).waiting.some(isStale)) await keep(session, (n) => (isStale(n) ? null : n));
        const prompt = event.data.prompt.trim();
        const { queued } = sessions.notes(session);
        const isQueued = queued.includes(prompt);
        if (isQueued) await keep(session, (n) => n, queued.filter((l) => l !== prompt));
        const note = given(session, session);
        return note.context || !isQueued ? note : { context: await nothingLeft() };
      }
      if (event.event === "Stop" && isLead && !event.data.stop_hook_active) {
        const notes = waitingFor(session, session).filter((n) => n.asked === null && !n.reply);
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
    take,
    isToWake: async (session) => toWakeFor(session, await config()) !== null,
    wake,
  };
}
