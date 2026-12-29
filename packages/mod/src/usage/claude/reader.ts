// The Claude Code reader (isoplan-app#531): a person's own sessions, from the transcripts Claude Code
// keeps on this computer, counted a day at a time. It only reads them. What it knows of each session
// is in its state (state.ts), so a count costs what was written since the last one.
//
// - A session is a conversation between a person and their lead agent with at least one reply. A run
//   a script started (`claude -p`, the Agent SDK) adds its tokens and nothing else; one the floor
//   drove is a person's (whose-session.ts). What Isoplan starts for itself isn't read at all.
// - One continued in a new file is one session (fold-line.ts, days.ts).
// - Repos are placed at every count, while an edited file's folder is likely still there.
// - A count out of time stops where it is, and says no day is complete that wasn't before; the next goes on from there.

import path from "node:path";
import { dirname, pathKey } from "../../data-layer/git.js";
import type { RealSshHost } from "../../data-layer/ssh-host-alias.js";
import { daysBefore, localDay } from "../day.js";
import { createEditedRepos } from "../edited-repos.js";
import { localIo } from "../local-io.js";
import type { ModelNames } from "../model-names.js";
import type { AgentUsage, Day, ReadContext, UsageReader } from "../types.js";
import { takeOutFrom } from "../unread.js";
import { completeFrom, keptDays, managedSettingsPath } from "./complete-from.js";
import { addConversation, conversations, daysOf } from "./days.js";
import type { FoldContext } from "./fold-line.js";
import { readTranscript } from "./read-transcript.js";
import { stateFrom, type ClaudeState, type SessionState } from "./state.js";
import { listTranscripts } from "./transcripts.js";
import { drivenFromTheFloor, isoplansOwn } from "./whose-session.js";

// How long a session's transcripts are gone before its share goes into the state's `past`: a folder that is only away for a while comes back before.
const GONE_DAYS = 30;

export interface ClaudeReaderOptions {
  /** Claude Code's config folder. */
  claudeDir: string;
  home: string;
  names: ModelNames;
  /** config.json's `touchedTools` and `shellTools`: the tools whose calls edit files. */
  touchedTools: readonly string[];
  shellTools: readonly string[];
  /** The settings files that may say how long Claude Code keeps a transcript, the winning one first. */
  settings?: readonly string[];
  /** Folders whose files are in no repo (edited-repos.ts). */
  scratch?: readonly string[];
  sshHost?: RealSshHost;
}

export function claudeCodeReader(o: ClaudeReaderOptions): UsageReader {
  const settings = o.settings ?? [managedSettingsPath(), path.join(o.claudeDir, "settings.json")];
  return async ({ now, previous, log, outOfTime }): Promise<AgentUsage> => {
    const state = stateFrom(previous?.state);
    const today = localDay(now);
    const before = previous?.completeFrom ?? null;
    const kept = await keptDays(settings);
    const transcripts = await listTranscripts(path.join(o.claudeDir, "projects"));
    let isCut = false;
    if (transcripts) {
      isCut = await readSessions(state, transcripts, before ?? daysBefore(today, kept - 1), { log, outOfTime });
      putAway(state, transcripts, today);
    }

    const days = daysOf(state, o.names);
    const from = isCut ? before : completeFrom({ today, kept, before, countedOn: state.countedOn, earliest: Object.keys(days)[0] ?? null, oldestKept: oldestWritten(state) });
    // Where a line couldn't be read, the sessions of that day and later are only partly known.
    const unread = Object.values(state.sessions).flatMap((s) => Object.values(s.files).flatMap((f) => (f.stoppedOn ? [{ from: f.stoppedOn, to: localDay(f.mtimeMs) }] : [])));
    const stoppedOn = unread.map((file) => file.from).sort()[0];
    if (stoppedOn) return { completeFrom: from, readable: false, unread: takeOutFrom(stoppedOn, days, unread), days, state };
    if (transcripts && !isCut) state.countedOn = today;
    return { completeFrom: from, readable: true, days, state };
  };

  /** Reads what is new in each; true when it ran out of time first. */
  async function readSessions(state: ClaudeState, transcripts: Awaited<ReturnType<typeof listTranscripts>> & {}, completeFrom: Day, { log, outOfTime }: Pick<ReadContext, "log" | "outOfTime">): Promise<boolean> {
    const [own, driven] = await Promise.all([isoplansOwn(o.claudeDir), drivenFromTheFloor(o.claudeDir)]);
    const seen = new Map<string, string>();
    for (const [id, s] of Object.entries(state.sessions)) for (const f of Object.values(s.files)) for (const hash of f.seen?.split(" ") ?? []) seen.set(hash, id);
    const repoOf = createEditedRepos({ claudeDir: o.claudeDir, remembered: state.repoFolders, ...(o.scratch && { scratch: o.scratch }), ...(o.sshHost && { sshHost: o.sshHost }) });
    const isDir = folderCheck();
    let unopened = 0;
    let isCut = false;

    for (const [id, files] of transcripts) {
      const session = (state.sessions[id] ??= sessionOf(state, id));
      if (driven.has(id)) session.driven = true;
      if (session.own) continue;
      const edits = new Map<string, { folder: string; day: Day }>();
      const context: Omit<FoldContext, "cursor" | "lead"> = {
        id,
        session,
        seen,
        touchedTools: o.touchedTools,
        shellTools: o.shellTools,
        home: o.home,
        isDir,
        edited(file, day) {
          const folder = dirname(file);
          const key = pathKey(folder);
          const known = edits.get(key);
          if (!known || day < known.day) edits.set(key, { folder, day });
        },
        folder: (cwd) => !own(id, cwd),
      };
      for (const file of files) {
        const upTo = state.pastSessions[id];
        if (upTo !== undefined && !session.files[file.name]) session.files[file.name] = { offset: 0, size: -1, mtimeMs: 0, tail: "", lastAt: upTo, countedUpTo: upTo };
        try {
          const how = await readTranscript(file, context, completeFrom, outOfTime);
          if (how === "own") {
            state.sessions[id] = { files: {}, days: {}, own: true };
            edits.clear();
            break;
          }
          if (how === "cut") {
            isCut = true;
            break;
          }
        } catch {
          unopened++; // deleted, or held by another program: what is new in it is read next time
        }
      }
      for (const { folder, day } of edits.values()) {
        const placed = await repoOf(folder);
        if (placed === "outside") continue;
        if (placed === "gone") {
          if (!session.unplaced || day < session.unplaced) session.unplaced = day;
        } else {
          const repos = (session.repos ??= {});
          if (!repos[placed.repo] || day < repos[placed.repo]!) repos[placed.repo] = day;
        }
      }
      if (isCut) break;
    }
    if (unopened) log(`${unopened} of Claude Code's session files couldn't be read this time`);
    return isCut;
  }
}

function sessionOf(state: ClaudeState, id: string): SessionState {
  return { files: {}, days: {}, ...(state.pastSessions[id] !== undefined && { returned: true as const }) };
}

/** The day the oldest lead's transcript still there was last written; null with none. A subagent's goes with its lead's, however old. */
function oldestWritten(state: ClaudeState): Day | null {
  const written = Object.values(state.sessions).flatMap((s) => (s.goneSince ? [] : Object.entries(s.files).flatMap(([name, f]) => (name.split("/").length === 2 && f.mtimeMs > 0 ? [f.mtimeMs] : []))));
  return written.length ? localDay(written.reduce((a, b) => Math.min(a, b))) : null;
}

/** Moves the conversations whose transcripts are all long gone into the state's `past`. */
function putAway(state: ClaudeState, transcripts: ReadonlyMap<string, unknown>, today: Day): void {
  for (const [id, s] of Object.entries(state.sessions)) {
    if (transcripts.has(id)) delete s.goneSince;
    else s.goneSince ??= today;
  }
  const since = daysBefore(today, GONE_DAYS);
  for (const ids of conversations(state.sessions)) {
    const sessions = ids.map((id) => state.sessions[id]!);
    if (!sessions.every((s) => s.goneSince && s.goneSince <= since)) continue;
    addConversation(state.past, sessions);
    for (const id of ids) {
      const { own, files } = state.sessions[id]!;
      if (!own) state.pastSessions[id] = Math.max(state.pastSessions[id] ?? 0, ...Object.values(files).map((f) => f.lastAt));
      delete state.sessions[id];
    }
  }
}

// Whether a path is a folder, each looked up once a count: a shell command that copies names one often.
function folderCheck(): (p: string) => boolean {
  const { isDirSync } = localIo();
  const known = new Map<string, boolean>();
  return (p) => {
    let is = known.get(p);
    if (is === undefined) known.set(p, (is = isDirSync(p)));
    return is;
  };
}
