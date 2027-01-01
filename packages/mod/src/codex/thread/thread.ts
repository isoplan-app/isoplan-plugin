// What this process knows of one of Codex's threads: a session's lead, or a subagent. Codex gives each a
// server of its own, but may hand one process's thread to another at any time (a session opened again, a
// /clear), so everything is kept by the thread's id, and only what can be lost: Isoplan's app has the rest.

import { NOTHING_DRAWN, type DrawnOffer } from "../footer/drawn-offer.js";
import type { Snapshot } from "./snapshot.js";
import { nothingShown, type Shown } from "./shown.js";

export interface Thread {
  readonly id: string;
  /** The session it belongs to: its own id, or for a subagent's thread its lead's. */
  session: string;
  /** The session's folder, from the footer or a hook that says it. */
  folder: string | null;
  /** Codex's last footer read of it, and when that was; null while its footer isn't Isoplan's, or isn't on a screen. */
  snapshot: Snapshot | null;
  readAt: number | null;
  /** What the footer Codex shows now says is being done (footer/doing-line.ts); it is up to a second old. */
  drawnDoing: string | null;
  /** What its footer last offered with its numbers. */
  drawnOffer: DrawnOffer;
  /** A prompt of the person's has gone to the model, as this process saw it. */
  isPrompted: boolean;
  /** When a prompt last came in it, one that Isoplan used too; null while none did. */
  promptAt: number | null;
  /** Text for its agent that had no hook left to go with: it goes with the next one that can carry it. */
  owed: string[];
  /** Lines for the person that a tool of the model's left: a hook shows them, as a tool's own answer can't. */
  toSay: string[];
  /** The key Isoplan's app gave this session for changes to an office's settings (pipe/server.ts). Never shown, never given to the model. */
  settingsKey: string | null;
  /** The offices whose earlier session this one may ask, by server. */
  mayAsk: Map<string, boolean>;
  shown: Shown;
}

const newThread = (id: string, known: Partial<Shown>): Thread => ({ id, session: id, folder: null, snapshot: null, readAt: null, drawnDoing: null, drawnOffer: NOTHING_DRAWN, isPrompted: false, promptAt: null, owed: [], toSay: [], settingsKey: null, mayAsk: new Map(), shown: { ...nothingShown(), ...known } });

/** Whether it is a session's lead, as far as is known: a subagent's thread is only told from one by its hooks. */
export const isLead = (thread: Pick<Thread, "id" | "session">): boolean => thread.session === thread.id;

/**
 * Whether nothing has been asked of the session yet, so a handover can be taken in it: no prompt went to
 * the model that this process saw, and Codex shows no tokens used, which it does for a session that was
 * opened again. With no footer to go by, only the first of the two is known.
 */
export const isFresh = (thread: Pick<Thread, "isPrompted" | "snapshot">): boolean => !thread.isPrompted && !thread.snapshot?.isUsed;

export interface Threads {
  /** The thread of this id, new when it isn't known. */
  of(id: string): Thread;
  /** Takes in a footer read, and answers with its thread. */
  read(snapshot: Snapshot, at: number): Thread;
  all(): Thread[];
}

/** `known`: what is already known of every session on this computer, as a new one starts with it. */
export function createThreads(known: () => Partial<Shown> = () => ({})): Threads {
  const threads = new Map<string, Thread>();
  const of = (id: string) => {
    let thread = threads.get(id);
    if (!thread) threads.set(id, (thread = newThread(id, known())));
    return thread;
  };
  return {
    of,
    read(snapshot, at) {
      const thread = of(snapshot.thread);
      thread.snapshot = snapshot;
      thread.readAt = at;
      thread.folder ??= snapshot.folder;
      return thread;
    },
    all: () => [...threads.values()],
  };
}
