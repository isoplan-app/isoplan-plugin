// Which sessions of a coding agent have had their window closed. No hook says so, and the agent may keep a
// closed session for a minute (Codex's background server does, its MCP server with it), so two things that
// do show are put together: the footer of the session on a screen is read about once a second, and stops
// being read as its window closes; and the window is a program, which has then ended.
//
// Neither is enough alone. A footer isn't read either while its person looks at something else in the same
// window (Codex's /side, its list of agents), and a window that ended may have shown another session. So:
// - the windows there are as a session comes on a screen are noted, its own among them. Once every one of
//   those has ended, and it isn't read, it is closed;
// - where some still run, the window that ended was the one of the session read last before its end.
// Each only where the session was shown by one of them, and only once a footer that is still on a screen
// would have been read again. A session whose footer is read after all, or again, isn't closed.
//
// A session that isn't read may still be open (`mayBeOpen`): its person has a side chat beside it, or Codex's
// background server is away and will be back. That is so while there is a window that could have it: more of
// them run than sessions are read in one. One that was read in its place after it counts only once something
// was asked of it, as a side chat can't be told from a new session before that.
//
// A person with a footer of their own has none of this: nothing says which session a window shows. Nor has a
// window that closes within about three seconds of opening: it takes that long until its footer has been read
// and the system has said which windows there are.

import type { Config } from "../data-layer/config.js";
import { alive } from "../wake/lock.js";

/** One window of the agent's: its number, and a name no later program can have (window/codex-processes.ts). */
export interface AgentWindow {
  pid: number;
  key: string;
}

export interface ClosedWindowsOptions {
  /** The agent's windows open on this computer; null when the system wouldn't say. */
  list: () => Promise<AgentWindow[] | null>;
  isAlive?: (pid: number) => boolean;
  now?: () => number;
}

type Times = Pick<Config, "footerSilentSeconds" | "windowEndSeconds">;

export interface ClosedWindows {
  /** The session's footer was read at `at`; `isUsed`: something was asked of it before. */
  read(session: string, at: number, times: Times, o?: { isUsed?: boolean }): void;
  /** Whether the session's window has closed, and none shows it now. */
  isClosed(session: string, times: Times): boolean;
  /** Whether a window that runs still has the session, for all that can be told, though its footer isn't read now. False also where nothing is known of its window. */
  mayBeOpen(session: string, times: Times): boolean;
  /** How long, in ms, until that is known of every window that has ended; 0 once it is. */
  undecidedFor(times: Times): number;
}

interface Shown {
  /** The first and the last read since it came on a screen. */
  since: number;
  readAt: number;
  isUsed: boolean;
  /** When the windows were last asked for because of it. */
  askedAt: number;
  /** The windows of which one shows it; null while they aren't known. */
  by: Set<string> | null;
  /** It was read after the system named those, so the one that shows it is among them. */
  isSure: boolean;
  closedAt: number | null;
}

interface Watched extends AgentWindow {
  endedAt: number | null;
  /** The session it showed has been looked for. */
  isDecided: boolean;
}

// A session is forgotten once it hasn't been on a screen for this long.
const FORGET_MS = 24 * 3600_000;

export function createClosedWindows({ list, isAlive = alive, now = Date.now }: ClosedWindowsOptions): ClosedWindows {
  const sessions = new Map<string, Shown>();
  const windows = new Map<string, Watched>();
  // Those waiting for a list asked for after they came on a screen, and those the one asked for now is for.
  let waiting = new Set<string>();
  let asking = new Set<string>();
  let isListing = false;
  /** The windows the system named last, and when. */
  let named: { keys: Set<string>; at: number } | null = null;

  async function note(): Promise<void> {
    isListing = true;
    while (waiting.size) {
      asking = waiting;
      waiting = new Set();
      const running = await list().catch(() => null);
      if (!running) continue;
      for (const { pid, key } of running) if (!windows.has(key)) windows.set(key, { pid, key, endedAt: null, isDecided: false });
      const keys = new Set(running.map(({ key }) => key));
      named = { keys, at: now() };
      // Its number may be another program's by now.
      for (const window of windows.values()) if (!keys.has(window.key)) window.endedAt ??= now();
      for (const session of asking) {
        const shown = sessions.get(session);
        if (shown) shown.by = keys;
      }
      asking = new Set();
      for (const [id, { readAt }] of sessions) if (now() - readAt > FORGET_MS) sessions.delete(id);
      const noted = new Set([...keys, ...[...sessions.values()].flatMap(({ by }) => [...(by ?? [])])]);
      for (const key of windows.keys()) if (!noted.has(key)) windows.delete(key);
    }
    isListing = false;
  }

  /** The time a footer has to be read again after a window's end, if another still shows it. */
  const silentMs = ({ footerSilentSeconds }: Times) => footerSilentSeconds * 1000;

  /** Finds the windows that have ended, and the session each showed. */
  function look(times: Times): void {
    for (const window of windows.values()) if (window.endedAt === null && !isAlive(window.pid)) window.endedAt = now();
    for (const window of [...windows.values()].sort((a, b) => a.endedAt! - b.endedAt!)) {
      const { key, endedAt } = window;
      if (window.isDecided || endedAt === null || now() - endedAt < silentMs(times)) continue;
      const may = [...sessions.values()].filter((s) => s.by?.has(key) && s.closedAt === null && s.readAt <= endedAt && s.readAt >= endedAt - times.windowEndSeconds * 1000);
      // More than one: a footer that is read late on a busy computer is given longer.
      if (may.length > 1 && now() - endedAt < times.windowEndSeconds * 1000) continue;
      window.isDecided = true;
      const last = may.sort((a, b) => b.readAt - a.readAt)[0];
      if (last) last.closedAt = endedAt;
    }
  }

  /** When the last of the windows that may show it ended; null while one runs. */
  const allEndedAt = ({ by }: Shown): number | null => {
    if (!by?.size) return null;
    const ends = [...by].map((key) => windows.get(key)?.endedAt ?? null);
    return ends.includes(null) ? null : Math.max(...(ends as number[]));
  };

  return {
    read(session, at, times, { isUsed = true } = {}) {
      const shown = sessions.get(session);
      if (shown && at <= shown.readAt) return;
      look(times);
      const longMs = times.windowEndSeconds * 1000;
      // It came on a screen again, or another window shows it than those that did.
      const isBack = !shown || at - shown.readAt > longMs || (allEndedAt(shown) !== null && now() - shown.askedAt > longMs);
      if (shown) Object.assign(shown, { readAt: at, isUsed, closedAt: null });
      else sessions.set(session, { since: at, readAt: at, isUsed, askedAt: 0, by: null, isSure: false, closedAt: null });
      const read = sessions.get(session)!;
      // Its window was there as the system named them, whichever session that was asked for.
      if (!isBack && named && at > named.at && !waiting.has(session) && !asking.has(session)) Object.assign(read, { by: named.keys, isSure: true });
      if (!isBack) return;
      Object.assign(read, { since: at, isSure: false, askedAt: now() });
      waiting.add(session);
      if (!isListing) void note();
    },
    isClosed(session, times) {
      const shown = sessions.get(session);
      if (!shown) return false;
      look(times);
      if (shown.closedAt !== null) return true;
      const at = allEndedAt(shown);
      return at !== null && shown.readAt <= at && now() - at >= silentMs(times);
    },
    mayBeOpen(session, times) {
      const shown = sessions.get(session);
      if (!shown?.isSure) return false;
      look(times);
      const all = [...windows.values()];
      const running = all.filter(({ endedAt }) => endedAt === null);
      if (shown.closedAt !== null || !running.some(({ key }) => shown.by!.has(key))) return false;
      // One read before a window ended may be the one that was in it.
      const ended = Math.max(0, ...all.map(({ endedAt }) => endedAt ?? 0));
      const others = [...sessions].filter(([id, s]) => id !== session && s.isSure && s.readAt > ended && now() - s.readAt < silentMs(times) && (s.isUsed || s.since <= shown.readAt));
      return running.length > others.length;
    },
    undecidedFor(times) {
      look(times);
      const left = [...windows.values()].flatMap(({ endedAt, isDecided }) => (endedAt === null || isDecided ? [] : [endedAt + silentMs(times) - now()]));
      // One with more than one session to choose from is looked at again soon.
      return left.length ? Math.max(100, ...left) : 0;
    },
  };
}
