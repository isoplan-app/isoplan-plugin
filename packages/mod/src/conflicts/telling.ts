// What a session's agent and person are told of its conflicts (isoplan-app#490), until they were shown it:
// whoever shows it says so (lines.ts), and one that starts over, such as a hooks module that was
// reloaded, is told again. Kept in memory: the app that starts again is told by the office what wasn't
// shown yet.

import type { ConflictMessage } from "@isoplan/protocol";
import type { BeingSettled } from "./being-settled.js";
import type { ConflictNoteLine, ConflictNoticeLine, ConflictsLine } from "./lines.js";

/** Which conflict: its office and its id. */
export interface About {
  server: string;
  id: string;
}
export type Tell = (line: ConflictsLine | ConflictMessage) => void;
export type Notice = Omit<ConflictNoticeLine, "type" | "v" | "server" | "id" | "revision">;

export interface Telling {
  /** Who shows it from now on, who is told all that waits; null: nobody does. After that the notes wait no more, since each may be about how a conflict stood days ago. */
  to(tell: Tell | null): void;
  /** Whether a note of this conflict was missed like that, for the office's next word on it: asked once. */
  missed(about: About): boolean;
  /** A note for the agent, in place of one that waits. Done once it was said. */
  note(about: About, note: Pick<ConflictNoteLine, "agent" | "text" | "starts" | "revision" | "quiet">): Promise<void>;
  /** The office's own note, held while the two are compared. */
  held(about: About, note: ConflictMessage): void;
  /** The office's own note, as it was before the two could be compared: whoever shows it doesn't say so. */
  today(about: About, note: ConflictMessage): void;
  /** The office's own note goes to the agent, if it is still held. */
  unheld(about: About): void;
  /** The agent isn't given what waits any more. */
  drop(about: About): void;
  /** A line for the person. */
  notice(about: About, revision: number, notice: Notice): void;
  /** The files agree_on_conflict is for. */
  open(files: BeingSettled[]): void;
  /** Whether what the office said of this conflict at `revision` is still to be shown. */
  waits(id: string, revision: number): boolean;
  /** It was shown; whether that was still waiting. */
  shown(about: About & { revision?: number }): boolean;
  /** Which agents run has changed: a note may have to go to another. */
  agentsChanged(): void;
  /** Once all that was asked so far was said. */
  settled(): Promise<void>;
}

type Waiting = { said: string; line: ConflictNoteLine } | { held: ConflictMessage } | { today: ConflictMessage };

/** `whoHears`: the agent that hears of another's edit (edited-here.ts). `forLead`: what goes before a note about a finished subagent's. */
export function createTelling({ whoHears, forLead }: { whoHears(agent: string): { agent: string; subagent?: string | null }; forLead(task: string | null): Promise<string> }): Telling {
  let tell: Tell | null = null;
  let files: BeingSettled[] | null = null;
  const notes = new Map<string, About & { waiting: Waiting }>();
  const notices = new Map<string, ConflictNoticeLine>();
  const missed = new Set<string>();
  let away = false; // it was told, and isn't any more
  let saying: Promise<void> = Promise.resolve();

  const say = (line: ConflictsLine | ConflictMessage) => tell?.(line);
  /** Says the note that waits, to the agent it is for now; `again`: only when that is another than before. */
  const sayNote = (id: string, again = false) =>
    (saying = saying.then(async () => {
      const waiting = notes.get(id)?.waiting;
      if (!waiting || !("line" in waiting)) return;
      const { agent, subagent } = whoHears(waiting.line.agent);
      if (again && waiting.said === agent) return;
      const text = subagent === undefined ? waiting.line.text : `${await forLead(subagent)}\n\n${waiting.line.text}`;
      if (notes.get(id)?.waiting !== waiting) return;
      waiting.said = tell ? agent : "";
      say({ ...waiting.line, agent, text });
    }));
  const wait = ({ server, id }: About, waiting: Waiting) => notes.set(id, { server, id, waiting });

  return {
    to(now) {
      if (away) for (const [id, { waiting }] of notes) if ("line" in waiting) (notes.delete(id), missed.add(id));
      away = !now;
      tell = now;
      if (!now) return;
      if (files) say({ type: "conflicts-open", v: 1, files });
      for (const [id, { server, waiting }] of notes) {
        if ("line" in waiting) void sayNote(id);
        else if ("held" in waiting) say({ type: "conflict-note-held", v: 1, server, id, note: waiting.held });
      }
      for (const line of notices.values()) say(line);
    },
    missed: ({ id }) => missed.delete(id),
    note(about, note) {
      wait(about, { said: "", line: { type: "conflict-note", v: 1, server: about.server, id: about.id, ...note } });
      return sayNote(about.id);
    },
    held(about, note) {
      wait(about, { held: note });
      say({ type: "conflict-note-held", v: 1, server: about.server, id: about.id, note });
    },
    today(about, note) {
      wait(about, { today: note });
      say(note);
    },
    unheld({ id }) {
      const waiting = notes.get(id)?.waiting;
      if (!waiting || !("held" in waiting)) return;
      notes.delete(id);
      say(waiting.held);
    },
    drop({ server, id }) {
      missed.delete(id);
      if (notes.delete(id)) say({ type: "conflict-note-dropped", v: 1, server, id });
    },
    notice({ server, id }, revision, notice) {
      const line: ConflictNoticeLine = { type: "conflict-notice", v: 1, server, id, revision, ...notice };
      notices.set(id, line);
      say(line);
    },
    open(now) {
      if (files && files.length === now.length && files.every((file, n) => file.path === now[n]!.path && file.with === now[n]!.with)) return;
      files = now;
      say({ type: "conflicts-open", v: 1, files });
    },
    waits(id, revision) {
      const waiting = notes.get(id)?.waiting;
      return notices.get(id)?.revision === revision || (!!waiting && "line" in waiting && waiting.line.revision === revision);
    },
    shown({ id, revision }) {
      const waiting = notes.get(id)?.waiting;
      if (waiting && "line" in waiting && waiting.line.revision === revision) return notes.delete(id);
      return revision !== undefined && notices.get(id)?.revision === revision && notices.delete(id);
    },
    agentsChanged() {
      for (const id of notes.keys()) void sayNote(id, true);
    },
    settled: () => saying,
  };
}
