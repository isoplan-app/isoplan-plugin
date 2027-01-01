// Conflicts between two agents (isoplan-app#490) in the Codex sessions of this computer: what a hooks module
// does inside Claude Code (hooks/conflict-agree.ts). Isoplan's app compares the two changes and says what
// there is to show (conflicts/lines.ts). Here that goes to the agent among its other notes (agent-notes.ts),
// and to the person down their session's own connection (codex/conflicts/).
//
// - One note of a conflict waits at a time: a newer one takes the place of one the agent wasn't given yet,
//   whichever of the session's agents either is for.
// - No turn is held at its end for one. The person sees what the agent is told there, so that can only be a
//   line which sends it to its note, and it would have no note yet. It has it with its next tool call, or
//   is started for it once it has nothing to do, with the note beside that line.
// - The office's own note waits, seen by nobody, while the two are compared. It is saved as it always was, so
//   an app that stops before it knows gives it once it has started again, and the agent checks in git itself.
//   Any other has another agent's lines and words, so it is in no file (ADR 0004): the app says it again.
// - A line for the person goes to each new connection too, until the session says that they have read it.

import { createHash } from "node:crypto";
import type { ConflictMessage } from "@isoplan/protocol";
import { parseSessionId, sessionId as idOf } from "@isoplan/protocol/session-id";
import type { BeingSettled } from "../conflicts/being-settled.js";
import type { ConflictsInSessions, ConflictsOfSession } from "../conflicts/in-sessions.js";
import type { ConflictNoteLine, ConflictNoticeLine, ConflictsLine } from "../conflicts/lines.js";
import type { ConflictRequest } from "../conflicts/request.js";
import type { Told } from "../pipe/pipe.js";
import { CONFLICT_KEY, type NoteToAdd } from "./agent-notes.js";

export interface ConflictsInCodexOptions {
  conflicts: Pick<ConflictsInSessions, "forSession" | "ask" | "openFiles">;
  /** Adds a note for `agent` (its bare id) of a session. */
  note(session: string, agent: string, note: NoteToAdd, had?: () => void): Promise<void>;
  dropNotes(session: string, isIt: (key: string) => boolean): Promise<void>;
  /** The office's own note, as its agent reads it, with how to check it in git. */
  officesNote(message: ConflictMessage): Promise<Pick<NoteToAdd, "line" | "text">>;
  /** Sends the session's person's side a line; nothing while it isn't connected. */
  send(session: string, line: ConflictNoticeLine): void;
  log(text: string): void;
}

/** Sessions go by their bare ids here, as in the rest of the runner. */
export interface ConflictsInCodex {
  /** For one report of a session (data-layer/report-session.ts). */
  forSession(session: string): ConflictsOfSession;
  /** The office's own note, in a session whose conflicts can't be compared. */
  noted(session: string, message: ConflictMessage): Promise<void>;
  /** What the session's agent says about a conflict, or that a line was shown there. */
  ask(session: string, request: ConflictRequest): Promise<Told>;
  /** What a new connection of the session's has to be told again. */
  again(session: string): ConflictNoticeLine[];
  /** The files its agent settles with agree_on_conflict, as absolute paths. */
  openFiles(session: string): BeingSettled[];
}

/** What a note's key begins with: its conflict. */
const keysOf = (id: string) => `${CONFLICT_KEY}${id}:`;
const OFFICES = "offices";
/** The app says a note again to whoever starts to show them. */
const keyOf = ({ id, agent, text }: ConflictNoteLine) => keysOf(id) + createHash("sha256").update(`${agent}\n${text}`).digest("hex").slice(0, 16);

export function createConflictsInCodex(o: ConflictsInCodexOptions): ConflictsInCodex {
  /** The last line for the person about each conflict, by session and by the conflict's id, until they have read it. */
  const unread = new Map<string, Map<string, ConflictNoticeLine>>();

  async function addOffices(session: string, message: ConflictMessage, isHeldBack = false): Promise<void> {
    const agent = parseSessionId(message.agent);
    if (!agent) return;
    const { between } = message;
    await o.note(session, agent.id, { ...(await o.officesNote(message)), ...(between && { key: keysOf(between.id) + OFFICES, mayComeAgain: true as const }), ...(isHeldBack && { isHeldBack: true as const }) });
  }

  async function addNote(session: string, line: ConflictNoteLine): Promise<void> {
    const agent = parseSessionId(line.agent);
    if (!agent) return;
    const { server, id, text, revision, starts, quiet } = line;
    const key = keyOf(line);
    await o.dropNotes(session, (other) => other.startsWith(keysOf(id)) && other !== key);
    const about: NoteToAdd = { line: quiet ? null : (starts ?? null), text, key, holds: false, isNeverSaved: true, mayComeAgain: true };
    await o.note(session, agent.id, about, () => void o.conflicts.ask(idOf("codex", session), { do: "shown", server, id, ...(revision !== undefined && { revision }) }));
  }

  return {
    forSession(session) {
      const held = new Map<string, ConflictMessage>();
      // One line at a time, in the order they came.
      let turn: Promise<void> = Promise.resolve();
      const inTurn = (work: () => Promise<unknown>) => void (turn = turn.then(async () => void (await work())).catch((err: Error) => o.log(`a note about a conflict couldn't be kept for the agent of session ${session}: ${err.message}`)));

      function took(line: ConflictsLine | ConflictMessage): void {
        switch (line.type) {
          case "conflict":
            if (line.between) held.delete(line.between.id);
            return inTurn(() => addOffices(session, line));
          case "conflict-note-held":
            held.set(line.id, line.note);
            return inTurn(() => addOffices(session, line.note, true));
          case "conflict-note":
            held.delete(line.id);
            return inTurn(() => addNote(session, line));
          case "conflict-note-dropped":
            held.delete(line.id);
            return inTurn(() => o.dropNotes(session, (key) => key.startsWith(keysOf(line.id))));
          case "conflict-notice": {
            const lines = unread.get(session) ?? new Map<string, ConflictNoticeLine>();
            unread.set(session, lines.set(line.id, line));
            return o.send(session, line);
          }
          case "conflicts-open":
            // Asked for when it matters (openFiles): a subagent's own process hears nothing.
            return;
        }
      }

      const of = o.conflicts.forSession(idOf("codex", session), took);
      return {
        ...of,
        ended() {
          of.ended();
          // The app says its own notes again once the session is reported again and the office says that they still stand. It may have nothing to say by then of one that was being compared.
          const kept = [...held.values()];
          held.clear();
          inTurn(() => o.dropNotes(session, (key) => key.startsWith(CONFLICT_KEY) && !key.endsWith(`:${OFFICES}`)));
          for (const message of kept) inTurn(() => addOffices(session, message));
        },
      };
    },
    noted: addOffices,
    ask(session, request) {
      const lines = unread.get(session);
      if (request.do === "shown" && lines?.get(request.id)?.revision === request.revision) lines!.delete(request.id);
      return o.conflicts.ask(idOf("codex", session), request);
    },
    again: (session) => [...(unread.get(session)?.values() ?? [])],
    openFiles: (session) => o.conflicts.openFiles(idOf("codex", session)),
  };
}
