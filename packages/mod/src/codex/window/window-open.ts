// Whether the window that shows a session is open, for a person with a footer of their own: Codex never
// reads Isoplan's there, which says so for everybody else (footer/footer.ts). An agent that has nothing to
// do may be started only while it is.
//
// Seen with a real Codex (0.180.0):
// - a window that holds its sessions itself (`--no-daemon`) is this process's own parent, and this ends
//   within a second of it;
// - the background server holds those of every other window. When one closes, its session stays there for
//   another minute (kept-for.ts), this process with it, and neither `thread/loaded/list` nor `thread/read`
//   says that nobody shows it any more; then both go.
//
// So for the second kind the windows themselves tell. Those there are as the person types in the session
// are noted, theirs among them: while each of them runs, theirs does. Where one has closed it may have been
// theirs, and that is known a minute later: a session that is still held then is shown by another.
//
// Either kind of window can go on to another session, with /new: the one it left counts as shown for up
// to that minute.

import { isLead, type Thread } from "../thread/thread.js";
import { codexProcesses, isWindow } from "./codex-processes.js";

export interface WindowOpen {
  /** The person typed in the thread's session just now. */
  typedIn(thread: Thread): void;
  /** When the session's window was last seen to be open, in ms: now, or once that can be told. Null when it can't be. */
  openAt(thread: Thread): Promise<number | null>;
}

export interface WindowOpenOptions {
  /** The process that started this one. */
  parent?: number;
  list?: typeof codexProcesses;
  /** How long Codex's background server keeps a session that no window shows, and some more. */
  keptForMs(): Promise<number>;
  sleep?(ms: number): Promise<void>;
  now?: () => number;
}

export function createWindowOpen({ parent = process.ppid, list = codexProcesses, keptForMs, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()), now = Date.now }: WindowOpenOptions): WindowOpen {
  /** By session: the windows of which one shows it; null while the system wouldn't say. */
  const mayShow = new WeakMap<Thread, Promise<string[] | null>>();
  // Whether the window is this process's own parent, once that is known: then nothing needs to be listed.
  let hasOwnWindow = false;
  const windows = async (): Promise<string[] | null> => {
    const all = await list().catch(() => null);
    const starter = all?.find(({ pid }) => pid === parent);
    hasOwnWindow ||= !!starter && isWindow(starter);
    return all && all.filter(isWindow).map(({ key }) => key);
  };
  return {
    typedIn(thread) {
      if (!hasOwnWindow) mayShow.set(thread, windows());
    },
    async openAt(thread) {
      if (!isLead(thread) || thread.readAt !== null) return null;
      for (;;) {
        const noted = mayShow.get(thread);
        const before = await noted;
        const at = now();
        if (hasOwnWindow) return at;
        const running = before?.length ? await windows() : null;
        if (!running) return null;
        const left = before!.filter((key) => running.includes(key));
        if (left.length === before!.length) return at;
        await sleep(await keptForMs());
        // It is still held, so none of those that had closed showed it. The person may have typed in it since.
        if (mayShow.get(thread) === noted) mayShow.set(thread, Promise.resolve(left));
      }
    },
  };
}
