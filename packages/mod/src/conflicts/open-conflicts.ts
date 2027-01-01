// The conflicts one session has (isoplan-app#490), as its app knows them: from the comparison that begins one, or
// from the office, which tells an app that restarted how each stands. What the office said last is what holds.

import { conflictHasEnded, type ConflictLines, type ConflictOtherSide, type ConflictOutcomeMessage, type ConflictProposal, type ConflictState } from "@isoplan/protocol";
import type { BeingSettled } from "./being-settled.js";
import { namesFile } from "./names-file.js";
import { nameForPeople } from "./other-side.js";
import type { About } from "./telling.js";

/** The lines a side proposes, as this side opened them. `by`: the session that did. */
export interface Proposed {
  by: string;
  round: number;
  what: ConflictProposal;
  /** The exchange that its hashes are of (conflict-keys.ts). */
  exchange: string;
}

export interface OpenConflict extends About {
  /** Whose edit it is about. */
  agent: string;
  /** Where the file is; null when this app doesn't know, as after a restart long after the edit. */
  path: string | null;
  /** The file as the agent knows it. */
  file: string;
  with: ConflictOtherSide;
  /** `comparing`: the apps are finding out whether git can merge the two. `touches`: it can't, and nobody proposed anything yet. */
  state: "comparing" | "touches" | ConflictState;
  /** How many proposals were taken. */
  round: number;
  /** The last the office said of it to this session. */
  revision: number;
  noMoreRounds: boolean;
  /** Where the two touch, by the lines either side sent last, and the exchange they came in, which what this side says next goes by too. */
  places: (Pick<ConflictLines, "version" | "places"> & { exchange: string }) | null;
  /** The proposal that stands, or was agreed to. */
  proposed: Proposed | null;
  /** The person read, or may have before this app started again, that it isn't resolved yet. */
  unanswered: boolean;
  /** Ends the comparison under way. */
  comparing: AbortController | null;
  /** What this side's agent said last. */
  lastSaid?: ConflictOutcomeMessage;
  /** The look at whether the file has the agreed lines yet that goes on now (agreed-lines.ts). */
  looking?: object;
}

export interface OpenConflicts {
  get(id: string): OpenConflict | undefined;
  set(conflict: OpenConflict): void;
  forget(id: string): void;
  all(): OpenConflict[];
  /** The one that the agent can say something about in this file, as it named it; the newest of several. */
  inFile(named: string): OpenConflict | null;
  /** The files that have one, and with whom. */
  files(): BeingSettled[];
  /** One thing at a time about a conflict: what the office tells of it, and what the agent says. */
  inTurn<T>(id: string, work: () => Promise<T>): Promise<T>;
}

/** Whether the agent can say something about it: the two are known to conflict, and it isn't over. */
export const isTheAgents = ({ state }: OpenConflict) => state === "touches" || (state !== "comparing" && !conflictHasEnded(state));

/** Whether the two apps or their agents are still at it. */
export const isUnderWay = (conflict: OpenConflict | undefined) => !!conflict && (conflict.state === "comparing" || isTheAgents(conflict));

export function createOpenConflicts(): OpenConflicts {
  const conflicts = new Map<string, OpenConflict>();
  const turns = new Map<string, Promise<unknown>>();
  const theirs = () => [...conflicts.values()].filter(isTheAgents);
  return {
    get: (id) => conflicts.get(id),
    set(conflict) {
      conflicts.delete(conflict.id);
      conflicts.set(conflict.id, conflict);
    },
    forget(id) {
      conflicts.get(id)?.comparing?.abort();
      conflicts.delete(id);
    },
    all: () => [...conflicts.values()],
    inFile: (named) => theirs().findLast(({ path, file }) => (path ? namesFile(path, named) : namesFile(file, named))) ?? null,
    files: () => theirs().flatMap(({ path, with: side }) => (path ? [{ path, with: nameForPeople(side) }] : [])),
    inTurn(id, work) {
      const done = (turns.get(id) ?? Promise.resolve()).then(work);
      const ended = done.catch(() => {}).then(() => {
        if (turns.get(id) === ended) turns.delete(id);
      });
      turns.set(id, ended);
      return done;
    },
  };
}
