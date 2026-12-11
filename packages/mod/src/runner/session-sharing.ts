// Session sharing on this machine (isoplan-app#466, ADR 0016), and the person's handovers each office
// tells the runner of.
//
// Whether a session goes to an office server: yes when it requires it, for all its offices or the one
// whose repo the session is in (`requiredRepos`), else as config.json's `sessionSharing` says, set from
// the tray menu or the floor, else the server's default from its plan, which its `session-sharing`
// gives. The last word of each server is kept in runner/sharing.json, so a session that starts before
// the runner's link is up isn't sent to one that doesn't want it shared. Until a server has said,
// nothing is sent to it (`shares` is null, and report-session.ts holds the session): one that takes
// session sharing sends `session-sharing` first after the runner's hello. A server is taken for one
// from before only when that is clear: no `session-sharing` came within OLD_SERVER_MS of a hello,
// whatever else it sent. Then it gets sessions as before, unless config.json says off, and its word
// kept in sharing.json goes (it was downgraded, say). A `session-sharing` this runner can't read
// proves nothing: it is logged, and the server's last word stands, or without one, sessions stay
// held. Off, the runner reports nothing of the session, not even its hello (reporting.ts,
// report-session.ts): a handover from it goes on the command's own link, and the runner still
// answers questions about it.
//
// An office's `handovers` says which handovers wait for this person, which they made, and which they
// took. The waiting ones go to every session's hooks module, for the band above its prompt, each saying whether
// that session's folder is in the handover's repo and, when it is, the link to the office's page that
// takes it there with one click (isoplan-app#466; isWaiting checks Accept's code). One to a new
// session of the person's own never goes to the session it was handed over from (isoplan-app#469),
// which its office's `given` names. They are the
// session's notices too (isoplan-app#469): all of them, from what the offices last sent, never asking
// one, sent to a hooks module as it connects and given to its pipe's end that asks as the session
// starts, whether or not the session has a transcript yet; a session that
// handed work over stays askable while its handover is open and for handoverAskableDays after it is
// taken; and a session that took one hears its ask rights through here, since an unshared one has no
// link of its own to hear them on.
//
// Rejecting (isoplan-app#469): the band's Reject sends `handover-reject` to the office the handover
// waits in, only one whose `handovers` says `rejected`, so takes rejects. A handover the person made
// that its receiver rejected comes in that office's `rejected` until a session of theirs showed it.
// It goes to one session alone, as a `handover-rejected` line: the session it was handed over from,
// while that is connected here; else, only once it isn't, the first session that started after the
// rejection. Only a hooks module whose hello says `rejections` is sent one. Once sent, the office is
// told it was seen (`handover-rejection-seen`), again each time it still lists it, so no other
// session shows it.
//
// Reminding later (isoplan-app#469): the band's `0: later` hides the handovers it showed in every
// session on this machine until the time its person picked, kept in runner/reminders.json by id, with
// the office each waits in. Then every session is sent them again. One that stops waiting in its
// office (taken, rejected, expired) is forgotten at once, so a handover never hides past its own end.

import path from "node:path";
import fs from "node:fs/promises";
import { PROTOCOL_VERSION, type AskRightsMessage, type HandoverRejectionSeenMessage, type HandoverRejectMessage, type HandoversMessage, type SessionSharingMessage } from "@isoplan/protocol";
import type { DataLayerLine, HandoversWaitingLine, SessionNotice } from "../lines.js";
import { handoverPageLink } from "./take-in-session.js";

const DAY = 24 * 60 * 60 * 1000;

export interface SessionSharing {
  /** An office's word: its default and requirement, or its handovers. A `set` is written to config.json. */
  take(server: string, message: SessionSharingMessage | HandoversMessage): void;
  /** The runner's link to `server` said its hello: it has OLD_SERVER_MS to say session-sharing. */
  linked(server: string): void;
  /** `server` sent a message of `type` that couldn't be read. */
  unreadable(server: string, type: string): void;
  /** The runner's link to `server` dropped. */
  unlinked(server: string): void;
  /**
   * Whether a session in a repo of `projects` (ids, any case) goes to `server` now, with config.json's
   * `sessionSharing` as it is; with no `projects`, whether any session might. Null until the server has said.
   */
  shares(server: string, chosen: boolean | null, projects?: readonly string[]): boolean | null;
  /** Until when the session (its bare id) is askable for a handover made from it: Infinity while one is open, null for none. */
  askableUntil(session: string, askableDays: number): number | null;
  /** A hooks module connected: its lines from the offices' last words, and its notices. */
  rehooked(session: string): void;
  /** The notices of the session (a bare id) in `cwd`, from what the offices last sent (isoplan-app#469). */
  notices(session: string, cwd: string): Promise<SessionNotice[]>;
  /** Whether an office says the handover with take code `code` waits for this person. */
  isWaiting(code: string): boolean;
  /** The repos the waiting handover with take code `code` checks out, as its office says; null when it doesn't say. */
  reposOf(code: string): { path: string; remote: string }[] | null;
  /** Rejects the waiting handover `id` through the office it waits in (isoplan-app#469): sent, or why not. */
  reject(id: string): "sent" | "not-waiting" | "unreachable";
  /** Hides the waiting handovers `ids` in every session until `until` (ms), for the band's remind-me-later: how many of them wait. */
  remindLater(ids: readonly string[], until: number): number;
}

export interface SessionSharingOptions {
  /** runner/sharing.json. */
  file: string;
  /** runner/reminders.json: the handovers hidden until a time, by id. */
  remindersFile: string;
  /** The hooks modules connected now, by bare session id, each with its folder and how to send it a line. */
  hooked(): Hooks[];
  /** The projects a session in `cwd` may report as, by id in lower case (data-layer/home.ts candidatesOf). */
  projectsOf(cwd: string): Promise<string[]>;
  /** Writes config.json's `sessionSharing`. */
  choose(on: boolean): Promise<void>;
  /** Sends `message` to `server` now, while its link is up: whether it went. */
  send(server: string, message: HandoverRejectMessage | HandoverRejectionSeenMessage): boolean;
  log(text: string): void;
  /** How long a server has after the runner's hello to say session-sharing; OLD_SERVER_MS when left out. */
  oldServerMs?: number;
}

/** How long after the runner's hello a server that hasn't said session-sharing is taken for one from before it, whatever else it said. */
export const OLD_SERVER_MS = 5000;

type Kept = Record<string, { default: boolean; required: boolean; requiredRepos?: string[] }>;
// The handovers hidden until a time, by id: the office each waits in, and when it shows again, in ms.
type Reminders = Record<string, { server: string; until: number }>;
// `since`: when its hooks module started, in ms; `rejections`: it shows a handover's rejection.
type Hooks = { session: string; cwd: string; since: number; rejections: boolean; send(line: DataLayerLine): void };

const bare = (session: string) => session.replace(/^claude-code:/, "");
// setTimeout's longest wait; a reminder further off is waited for in steps.
const LONGEST_TIMER_MS = 2 ** 31 - 1;
// A take code as the office compares them: upper case, without its dash.
const codeKey = (code: string) => code.replace("-", "").toUpperCase();

export async function openSessionSharing(o: SessionSharingOptions): Promise<SessionSharing> {
  const kept: Kept = ((await readJson(o.file)) as Kept | null) ?? {};
  const handovers = new Map<string, HandoversMessage>();
  const reminders: Reminders = ((await readJson(o.remindersFile)) as Reminders | null) ?? {};
  // The servers from before session sharing this run linked to, and the wait for each to say.
  const old = new Set<string>();
  const waits = new Map<string, ReturnType<typeof setTimeout>>();
  const stopWaiting = (server: string) => (clearTimeout(waits.get(server)), waits.delete(server));
  const isOld = (server: string) => {
    waits.delete(server);
    // What it said before, it no longer says.
    if (kept[server]) {
      delete kept[server];
      void save();
    }
    if (old.has(server)) return;
    old.add(server);
    o.log(`${server} didn't say session-sharing within ${o.oldServerMs ?? OLD_SERVER_MS} ms of the runner's hello, so it is taken for a server from before session sharing, and gets sessions as before unless config.json says off`);
  };
  // One write at a time, in order, each of `kept` as it is then.
  let saving: Promise<void> = Promise.resolve();
  const save = () =>
    (saving = saving.then(() =>
      writeAtomically(o.file, `${JSON.stringify(kept, null, 2)}\n`).catch((err: Error) => o.log(`session sharing couldn't be kept in ${o.file}: ${err.message}`)),
    ));
  // The rejections sent to a session, by handover id, so each goes to one alone.
  const rejectionsShown = new Set<string>();
  const showRejections = (server: string) => {
    for (const r of handovers.get(server)?.rejected ?? []) {
      if (!rejectionsShown.has(r.id)) {
        const hooked = o.hooked();
        const giving = hooked.find((h) => h.session === bare(r.session));
        const at = Date.parse(r.at);
        const target = giving ? (giving.rejections ? giving : null) : (hooked.find((h) => h.rejections && h.since > at) ?? null);
        if (!target) continue;
        rejectionsShown.add(r.id);
        target.send({ type: "handover-rejected", server, id: r.id, by: r.by, repo: r.repo, ...(r.reason && { reason: r.reason }) });
      }
      o.send(server, { type: "handover-rejection-seen", v: PROTOCOL_VERSION, id: r.id });
    }
  };
  const waitingLine = async (server: string, session: string, cwd: string): Promise<HandoversWaitingLine> => {
    const message = handovers.get(server);
    const rejectable = message?.rejected !== undefined;
    const givenHere = new Set(message?.given.filter((g) => bare(g.session) === session).map((g) => g.id));
    const waiting = (message?.waiting ?? []).filter((w) => !givenHere.has(w.id) && !reminders[w.id]);
    const projects = waiting.length ? await o.projectsOf(cwd).catch(() => []) : [];
    return {
      type: "handovers-waiting",
      server,
      waiting: waiting.map((w) => {
        const here = projects.includes(w.project.toLowerCase());
        const link = here ? handoverPageLink(server, w.id, session, w.linkSecret) : null;
        return { id: w.id, ...(w.title && { title: w.title }), from: w.from, code: w.code, repo: w.project.split("/").pop() || w.project, here, ...(link && { link }), ...(rejectable && { rejectable: true as const }) };
      }),
    };
  };
  const rights = (server: string, session: string): DataLayerLine[] =>
    (handovers.get(server)?.took ?? []).filter((t) => bare(t.session) === session).map((t) => ({ type: "ask-rights", v: PROTOCOL_VERSION, room: t.room, owner: t.owner, granted: t.granted, server }) satisfies AskRightsMessage & { server: string });
  const notices = async (session: string, cwd: string): Promise<SessionNotice[]> => {
    const lines = await Promise.all([...handovers.keys()].map((server) => waitingLine(server, session, cwd)));
    return lines.flatMap((line) => line.waiting.map((w) => ({ kind: "handover-waiting" as const, server: line.server, ...w })));
  };
  let changes = 0; // the offices' handovers that came
  // The last waiting line asked for each session and office: one worked out later than a newer one is never sent.
  const latest = new Map<string, number>();
  let asked = 0;
  const tell = (session: Hooks, server: string, withRights = true) => {
    if (withRights) for (const line of rights(server, session.session)) session.send(line);
    const key = `${session.session}\n${server}`;
    const n = ++asked;
    latest.set(key, n);
    void waitingLine(server, session.session, session.cwd).then((line) => latest.get(key) === n && session.send(line));
  };
  let savingReminders: Promise<void> = Promise.resolve();
  const saveReminders = () =>
    (savingReminders = savingReminders.then(() =>
      writeAtomically(o.remindersFile, `${JSON.stringify(reminders, null, 2)}\n`).catch((err: Error) => o.log(`the handovers to remind of later couldn't be kept in ${o.remindersFile}: ${err.message}`)),
    ));
  // Every session is sent the offices' handovers waiting again, with or without the ones hidden.
  const tellAll = (servers: Iterable<string>) => {
    changes++;
    for (const server of new Set(servers)) for (const session of o.hooked()) tell(session, server, false);
  };
  // The wait for the next reminder: those due show again, and the wait goes on to the next.
  let next: ReturnType<typeof setTimeout> | null = null;
  const remind = () => {
    if (next) clearTimeout(next);
    next = null;
    const now = Date.now();
    const due = Object.entries(reminders).filter(([, r]) => r.until <= now);
    for (const [id] of due) delete reminders[id];
    if (due.length) {
      void saveReminders();
      o.log(`reminding of ${due.length} handover${due.length === 1 ? "" : "s"} hidden until now`);
      tellAll(due.map(([, r]) => r.server));
    }
    const soonest = Math.min(...Object.values(reminders).map((r) => r.until));
    if (Number.isFinite(soonest)) {
      next = setTimeout(remind, Math.min(Math.max(soonest - now, 0), LONGEST_TIMER_MS));
      next.unref?.();
    }
  };
  remind();
  return {
    take(server, message) {
      if (message.type === "handovers") {
        handovers.set(server, message);
        // A handover hidden until later that no longer waits in its office is forgotten.
        const stillWaiting = new Set(message.waiting.map((w) => w.id));
        const ended = Object.entries(reminders).filter(([id, r]) => r.server === server && !stillWaiting.has(id));
        for (const [id] of ended) delete reminders[id];
        if (ended.length) {
          void saveReminders();
          remind();
        }
        changes++;
        for (const session of o.hooked()) tell(session, server);
        showRejections(server);
        return;
      }
      stopWaiting(server);
      old.delete(server);
      const before = kept[server];
      const requiredRepos = (message.requiredRepos ?? []).map((r) => r.toLowerCase()).sort();
      if (before?.default !== message.default || before.required !== message.required || (before.requiredRepos ?? []).join("\n") !== requiredRepos.join("\n")) {
        kept[server] = { default: message.default, required: message.required, ...(requiredRepos.length && { requiredRepos }) };
        void save();
      }
      if (message.set !== undefined) void o.choose(message.set).then(() => o.log(`session sharing turned ${message.set ? "on" : "off"} on this computer from the floor`), (err: Error) => o.log(`session sharing couldn't be written to config.json: ${err.message}`));
    },
    linked(server) {
      if (waits.has(server)) return;
      const wait = setTimeout(() => isOld(server), o.oldServerMs ?? OLD_SERVER_MS);
      wait.unref?.();
      waits.set(server, wait);
    },
    unreadable(server, type) {
      if (type !== "session-sharing") return;
      // It does say session-sharing, in words this runner can't read: not from before, and nothing is known of what it wants.
      stopWaiting(server);
      old.delete(server);
      o.log(`${server} sent a session-sharing this runner can't read, so sessions it hasn't said it takes stay held: update the Isoplan plugin`);
    },
    unlinked(server) {
      stopWaiting(server);
    },
    shares(server, chosen, projects) {
      const office = kept[server];
      if (!office) return old.has(server) ? (chosen ?? true) : null;
      const required = office.requiredRepos ?? [];
      const requiredHere = projects ? projects.some((p) => required.includes(p.toLowerCase())) : required.length > 0;
      return office.required || requiredHere || (chosen ?? office.default);
    },
    askableUntil(session, askableDays) {
      let until: number | null = null;
      for (const message of handovers.values())
        for (const given of message.given) {
          if (bare(given.session) !== session) continue;
          const end = given.open ? Infinity : given.takenAt ? Date.parse(given.takenAt) + askableDays * DAY : null;
          if (end !== null && (until === null || end > until)) until = end;
        }
      return until;
    },
    rehooked(session) {
      const hooks = o.hooked().find((h) => h.session === session);
      if (!hooks) return;
      for (const server of handovers.keys()) for (const line of rights(server, session)) hooks.send(line);
      for (const server of handovers.keys()) showRejections(server);
      // Worked out again when an office's handovers came meanwhile, so it never goes after a newer line.
      void (async () => {
        for (;;) {
          const at = changes;
          const now = await notices(session, hooks.cwd);
          if (at === changes) return hooks.send({ type: "notices", notices: now });
        }
      })();
    },
    notices,
    isWaiting(code) {
      for (const message of handovers.values()) if (message.waiting.some((w) => codeKey(w.code) === codeKey(code))) return true;
      return false;
    },
    reposOf(code) {
      for (const message of handovers.values()) for (const w of message.waiting) if (codeKey(w.code) === codeKey(code)) return w.repos ?? null;
      return null;
    },
    reject(id) {
      for (const [server, message] of handovers) {
        if (message.rejected === undefined || !message.waiting.some((w) => w.id === id)) continue;
        return o.send(server, { type: "handover-reject", v: PROTOCOL_VERSION, id }) ? "sent" : "unreachable";
      }
      return "not-waiting";
    },
    remindLater(ids, until) {
      let hidden = 0;
      for (const [server, message] of handovers)
        for (const w of message.waiting)
          if (ids.includes(w.id)) {
            reminders[w.id] = { server, until };
            hidden++;
          }
      if (!hidden) return 0;
      void saveReminders();
      o.log(`${hidden} handover${hidden === 1 ? "" : "s"} hidden until ${new Date(until).toISOString()}`);
      remind();
      tellAll(handovers.keys());
      return hidden;
    },
  };
}

// JSON from `file`, which may start with a byte order mark (as Windows PowerShell writes); null when missing or broken.
const readJson = (file: string): Promise<unknown> => fs.readFile(file, "utf8").then((text) => JSON.parse(text.replace(/^\uFEFF/, "")) as unknown, () => null);

let temps = 0;

/** Writes `text` to `file` whole or not at all: to a file beside it, then renamed over it. */
async function writeAtomically(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${++temps}.tmp`;
  try {
    await fs.writeFile(temp, text);
    await fs.rename(temp, file);
  } catch (err) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

/** Writes `sessionSharing` into the config.json at `file`, keeping everything else in it. */
export async function writeSessionSharing(file: string, on: boolean): Promise<void> {
  const text = await fs.readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? "{}" : Promise.reject(err)));
  const config = JSON.parse(text.replace(/^\uFEFF/, "")) as Record<string, unknown>;
  config.sessionSharing = on;
  await writeAtomically(file, `${JSON.stringify(config, null, 2)}\n`);
}

/**
 * Session sharing on this computer, for the tray menu: the person's own choice (`on`), as config.json
 * in `isoplanDir` says, else as the offices' defaults say (on when one shares by default, or none has
 * said); whether every office requires it on (`required`); and, when they differ, whether some do
 * (`some`), for all their repos or some.
 */
export async function sharingNow(isoplanDir: string): Promise<{ on: boolean; required: boolean; some: boolean }> {
  const chosen = ((await readJson(path.join(isoplanDir, "config.json"))) as { sessionSharing?: unknown } | null)?.sessionSharing;
  const offices = Object.values(((await readJson(path.join(isoplanDir, "runner", "sharing.json"))) as Kept | null) ?? {});
  const required = offices.length > 0 && offices.every((o) => o.required);
  const some = !required && offices.some((o) => o.required || !!o.requiredRepos?.length);
  const fallback = offices.length === 0 || offices.some((o) => o.default);
  return { on: typeof chosen === "boolean" ? chosen : fallback, required, some };
}
