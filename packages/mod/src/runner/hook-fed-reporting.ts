// Which sessions of a coding agent the runner reports when the agent's hooks tell of them
// (isoplan-app#489): beside reporting.ts, which finds Claude Code's by their transcripts. There is no
// transcript here to find a session by, or to see that one is still going.
//
// A session is reported from its first prompt on, at once, so the office has it before its first edit;
// one connected again (Isoplan's app started again, or the session resumed) from then on. It is
// reported for as long as it is there: no hook says that a session has ended, so it has once
// - its agent's connection to the runner is gone and hasn't come back within `agentGoneSeconds` (its
//   MCP server ends with it, and also starts again under a session that goes on); or
// - the window that showed it has closed, or its person went on to another session there, which is known
//   sooner (`gone`: closed-windows.ts, left-for-another.ts); or
// - its footer, which had been read about once a second, hasn't been for `footerQuietSeconds`, and
//   nothing has come from its hooks since: the connection can outlast the agent. One that is at work may
//   be out of sight while its person has another session open in the same window, where its footer isn't
//   read, and a long command tells nothing meanwhile: so it counts as there for `idleMinutes`.
// The first and the last say little while the window it was in may still have it (`mayBeOpen`,
// closed-windows.ts): the agent's server is away for a while, or a side chat is open beside the session. It
// counts as there for `idleMinutes` then too: taken for one that has ended, another could take a handover in
// its folder under it. Nor do they say anything of the time this computer slept.
// A session that moves to another folder is reported again from there, since the repo decides which
// office it goes to. One whose report ended by itself is reported again at its next event; one that another
// process still reports, once that lets go: as a new version of the plugin comes, the app of the earlier one
// may still be ending while the sessions have come to this one.

import type { AgentSessions } from "../data-layer/agent-events/sessions.js";
import { isAtWork } from "../data-layer/agent-events/turns.js";
import type { Config } from "../data-layer/config.js";
import type { Ended } from "../data-layer/report-session.js";
import { STOP_WAIT_MS, type Reporting } from "./reporting.js";
import { errorText, type Pattern } from "./scan.js";

/** One session for `report`: it reports it until `closed` settles, which says why. */
export interface HookFedToReport {
  sessionId: string;
  cwd: string;
  closed: Promise<string>;
}

export interface HookFedReportingOptions {
  sessions: Pick<AgentSessions, "state" | "footerAt" | "folders">;
  /** The session's connection to the runner, or null; a new one each time it connects. */
  connection: (sessionId: string) => object | null;
  config: () => Promise<Pick<Config, "agentGoneSeconds" | "footerQuietSeconds" | "footerSilentSeconds" | "sameWindowSeconds" | "windowEndSeconds" | "idleMinutes" | "failedCallSeconds" | "streamSeconds">>;
  report: (session: HookFedToReport) => Promise<Ended>;
  /** Whether another process reports the session, by its lock (wake/lock.ts). */
  isHeld: (sessionId: string) => Promise<boolean>;
  /** Why no window shows the session any more, where that is known; null while one may. */
  gone?: (sessionId: string, times: Pick<Config, "footerSilentSeconds" | "sameWindowSeconds" | "windowEndSeconds">) => string | null;
  /** Whether a window that runs may still have the session, though its footer isn't read. */
  mayBeOpen?: (sessionId: string, times: Pick<Config, "footerSilentSeconds" | "windowEndSeconds">) => boolean;
  log: (text: string) => void;
  /** The secret patterns a report's error is checked against before `log` says it (scan.ts errorText). */
  patterns: () => Promise<Pattern[] | null>;
  now?: () => number;
  stopWaitMs?: number;
}

/** The runner looks at every session once a second or so: one that hasn't for this much longer slept, with the computer. */
const SLEPT_MS = 10_000;

interface Seen {
  connection: object | null;
  /** When this connection was made, or the last one went. */
  since: number;
  running: { cwd: string; stop: (why: string) => void; done: Promise<void>; isStopped: boolean } | null;
  /** When the session was last heard of as its report ended by itself, or was ended from here. */
  leftAt: number | null;
  /** Another process reported it when it was tried last. */
  isHeld: boolean;
  /** It ended since it wasn't heard of: `after` this connection and what was heard of it last. More has to come for it to be there again. */
  quiet: { connection: object | null; after: number; why: string } | null;
}

export interface HookFedReporting extends Reporting {
  /** Settles once every session known to have ended by now is reported no more, and has let go of its folder. */
  settled(): Promise<void>;
}

export function watchHookFedSessions(o: HookFedReportingOptions): HookFedReporting {
  const { sessions, now = Date.now, stopWaitMs = STOP_WAIT_MS } = o;
  const seen = new Map<string, Seen>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let lookedAt = now();
  let awakeSince = lookedAt;

  type Limits = Awaited<ReturnType<HookFedReportingOptions["config"]>>;

  /** Why the session isn't there any more; null while it is, or can't be told yet. */
  const endedWhy = (id: string, s: Seen, limits: Limits): string | null => {
    const gone = o.gone?.(id, limits) ?? null;
    const heardAt = Math.max(sessions.footerAt(id) ?? 0, sessions.state(id)?.lastAt ?? 0);
    /** `why`, once it has been so for `seconds`, or for as long as a session out of sight may be there. */
    const quiet = (since: number, seconds: number, why: string): string | null => {
      if (s.quiet?.connection === s.connection && heardAt <= s.quiet.after) return s.quiet.why;
      const ms = now() - Math.max(since, awakeSince);
      if (ms <= seconds * 1000 || (ms <= limits.idleMinutes * 60000 && o.mayBeOpen?.(id, limits))) return null;
      s.quiet = { connection: s.connection, after: heardAt, why };
      return why;
    };
    if (!s.connection) return gone ?? quiet(s.since, limits.agentGoneSeconds, "its agent's link to the runner closed");
    const footerAt = sessions.footerAt(id);
    // Only a footer read over this connection says that reads were coming.
    if (footerAt === null || footerAt < s.since) return null;
    const state = sessions.state(id);
    if (state && isAtWork(state, now(), limits)) return null;
    return gone ?? quiet(heardAt, limits.footerQuietSeconds, "its agent stopped showing it, and nothing has come from it since");
  };

  const start = (id: string, s: Seen, cwd: string) => {
    let stop = (_why: string) => {};
    s.isHeld = false;
    const closed = new Promise<string>((resolve) => (stop = resolve));
    const done = o
      .report({ sessionId: id, cwd, closed })
      .then(
        (ended) => void (s.isHeld = ended.isHeld === true),
        async (err: unknown) => o.log(`couldn't report session ${id}: ${errorText(err, await o.patterns().catch(() => null))}`),
      )
      .then(() => {
        s.running = null;
        // Stopped for a move to another folder: reported from there at once.
        if (running.isStopped) void look();
        else if (!s.isHeld) s.leftAt = sessions.state(id)?.lastAt ?? now();
      });
    const running = { cwd, stop: (why: string) => ((running.isStopped = true), stop(why)), done, isStopped: false };
    s.running = running;
  };

  const consider = (id: string, limits: Limits) => {
    if (now() - lookedAt > limits.streamSeconds * 1000 + SLEPT_MS) awakeSince = now();
    lookedAt = now();
    const connection = o.connection(id);
    let s = seen.get(id);
    if (!s) {
      if (!connection) return;
      seen.set(id, (s = { connection, since: now(), running: null, leftAt: null, isHeld: false, quiet: null }));
    } else if (s.connection !== connection) Object.assign(s, { connection, since: now() });
    const gone = endedWhy(id, s, limits);
    if (gone) {
      s.running?.stop(gone);
      if (!s.running && !connection) seen.delete(id);
      return;
    }
    const state = sessions.state(id);
    if (!state?.prompted || !state.folder) return;
    if (s.running) {
      if (s.running.cwd !== state.folder) s.running.stop(`it works in ${state.folder} now, and is reported from there`);
      return;
    }
    if (!connection || s.isHeld || (s.leftAt !== null && state.lastAt <= s.leftAt)) return;
    start(id, s, state.folder);
  };

  // Every session connected, or that was.
  async function look(): Promise<void> {
    const limits = await o.config();
    for (const [id, s] of seen) if (s.isHeld && !(await o.isHeld(id))) s.isHeld = false;
    if (stopped) return;
    for (const id of new Set([...seen.keys(), ...sessions.folders().map((f) => f.session)])) consider(id, limits);
  }

  const next = async () => {
    let seconds = 1;
    try {
      await look();
      seconds = (await o.config()).streamSeconds;
    } catch (err) {
      o.log(`couldn't look for the sessions its agents' hooks tell of: ${String((err as Error)?.message ?? err)}`);
    }
    if (stopped) return;
    timer = setTimeout(() => void next(), seconds * 1000);
    timer.unref?.();
  };
  void next();

  return {
    heldOff: () => false,
    reporting: () => [...seen].flatMap(([id, s]) => (s.running ? [id] : [])),
    sessions: () => [...seen].flatMap(([session, s]) => (s.running ? [{ session, cwd: s.running.cwd }] : [])),
    async end(id, why) {
      const s = seen.get(id);
      if (!s?.running) return;
      s.leftAt = sessions.state(id)?.lastAt ?? now();
      const { stop, done } = s.running;
      stop(why);
      await done;
    },
    look,
    async settled() {
      await look();
      await Promise.all([...seen.values()].map(({ running }) => running?.isStopped && running.done));
    },
    rehook: (id) => {
      void o.config().then(
        (limits) => !stopped && consider(id, limits),
        () => {}, // looked at again within a second
      );
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      const running = [...seen.values()].flatMap((s) => s.running ?? []);
      for (const r of running) r.stop("the runner stopped");
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(running.map((r) => r.done)), new Promise((r) => (timeout = setTimeout(r, stopWaitMs)))]);
      clearTimeout(timeout);
    },
  };
}
