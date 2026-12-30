// The sessions of one coding agent that tells of itself through hooks (isoplan-app#489): takes each
// event as it comes, keeps what is known of each session, saved, and answers with it. It stands where
// createClaudeCode does for Claude Code: report-session.ts reads a session's facts from it.

import type { Project } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { Lead } from "../../runner/answerer.js";
import { attributionCache, createAttribution } from "../attribution.js";
import type { ReadInput, SourceRead } from "../claude-code.js";
import type { Config } from "../config.js";
import { normalize } from "../git.js";
import { createWorkspaceCheck, type WorkspaceIo } from "../workspace-folder.js";
import type { AgentEvent, ForkedFrom } from "./event.js";
import { wasHere } from "./folders.js";
import { isSessionName, savedStates } from "./saved-state.js";
import { leadWorking, sessionFacts, viewMs } from "./session-facts.js";
import { leadOf, newSession, type NotesState, type SessionState } from "./session-state.js";
import { forgetOutOfView, originRead, takeEvent } from "./take-event.js";
import { nameSeen } from "./title.js";

export interface AgentSessionsIo extends WorkspaceIo {
  claudeDir: string;
  realpath?(path: string): Promise<string> | string;
  isDirSync?(path: string): boolean;
  /** Whether this computer runs Windows, where the agent's shell is PowerShell. */
  windows: boolean;
  log: (text: string) => void;
}

/** What a coding agent shows of a session at its footer, read about once a second while the session is open on a screen. */
export interface FooterRead {
  /** The name the agent gives the session; null while it has none. */
  name: string | null;
  /** Its model's context window in tokens. */
  contextWindow: number | null;
  /** It shows tokens used, which it does from the session's first answer on. */
  used: boolean;
  /** It takes a prompt now, since no turn of the session's lead runs; absent when the agent doesn't say. */
  ready?: boolean;
  /** When a prompt last came in the session, in ms, one that Isoplan used too; absent while none did. */
  promptAt?: number;
  /** When it was read, in ms. */
  at: number;
}

export interface AgentSessions {
  source: Source;
  /** Reads what was saved. Call it once, before the first event. */
  load(): Promise<void>;
  /**
   * Takes one event. Resolves once it is saved, so an event that was answered is never lost.
   * `goesOn`: on a Stop, the turn doesn't end, since it is answered with something for the agent to do.
   */
  take(event: AgentEvent, options?: { goesOn?: boolean }): Promise<void>;
  /** Keeps what was read of a copy's origin since its start. Resolves once it is saved. */
  keepOrigin(session: string, origin: ForkedFrom): Promise<void>;
  /** Takes what the agent shows at a session's footer. */
  footer(session: string, read: FooterRead): Promise<void>;
  /** When `session`'s footer was last read, in ms; null when it hasn't been since this started. */
  footerAt(session: string): number | null;
  /** When a prompt last came in `session`, as its footer said, in ms: one that Isoplan used too, which is no event of the session. Null when none did since this started. */
  promptAt(session: string): number | null;
  /** The session's facts (ReadInput, SourceRead), as createClaudeCode reads them. */
  read(input: ReadInput): Promise<SourceRead>;
  /** What is known of a session; null for one never heard of. Not to be changed. */
  state(session: string): Readonly<SessionState> | null;
  /** What the runner needs of the session's lead before it forks it; null while its folder isn't known. */
  lead(session: string): Promise<Lead | null>;
  /** The model the session's lead last worked with; null while it isn't known. */
  model(session: string): string | null;
  /** The files the session's lead changed, absolute, newest first: a handover is made from the checkout they are in (handoff/worked-in.ts). */
  editedFiles(session: string): string[];
  /** Whether a prompt has gone to the model; true unless it is known that none has. */
  hasTurns(session: string): boolean;
  /** Whether it is known to have had none: its agent shows no tokens used, or where nobody sees what it shows, it began as a session of its own. */
  isNew(session: string): boolean;
  /** Each session's folder and when it was last heard of, newest first. */
  folders(): { session: string; cwd: string; at: number }[];
  /** What waits to be told to the session's agents. */
  notes(session: string): Readonly<NotesState>;
  /** Changes that. Resolves once it is saved. */
  keepNotes(session: string, notes: NotesState): Promise<void>;
  /** Calls `changed` with a session's id after each event of it, and when its footer says something new. */
  onChange(changed: (session: string) => void): void;
}

export function createAgentSessions(source: Source, io: AgentSessionsIo, loadConfig: () => Config | Promise<Config>): AgentSessions {
  const states = new Map<string, SessionState>();
  const footers = new Map<string, number>();
  const prompts = new Map<string, number>();
  const saved = savedStates(io.claudeDir, source, io.log);
  const isWorkspace = createWorkspaceCheck(io);
  const places = attributionCache();
  const listeners: ((session: string) => void)[] = [];
  const machine = { windows: io.windows, home: io.home, isDir: io.isDirSync && ((p: string) => io.isDirSync!(p)) };

  const of = (session: string, at: number): SessionState => {
    if (!isSessionName(session)) throw new Error(`"${session.slice(0, 80)}" is no ${source} session's id`);
    let state = states.get(session);
    if (!state) states.set(session, (state = newSession(source, session, at)));
    return state;
  };
  const changed = (session: string) => {
    for (const listener of listeners) listener(session);
  };

  return {
    source,
    async load() {
      const { agentSessionKeepDays } = await loadConfig();
      for (const state of await saved.load(agentSessionKeepDays, Date.now())) {
        if (!states.has(state.id)) states.set(state.id, state);
      }
    },
    async take(event, { goesOn = false } = {}) {
      const config = await loadConfig();
      const state = of(event.session, event.at);
      takeEvent(state, event, config, machine, goesOn);
      forgetOutOfView(state, viewMs(config));
      changed(event.session);
      await saved.save(state);
    },
    async keepOrigin(session, origin) {
      const state = of(session, Date.now());
      originRead(state, origin);
      await saved.save(state);
    },
    async footer(session, { name, contextWindow, used, ready, promptAt, at }) {
      footers.set(session, Math.max(at, footers.get(session) ?? 0));
      if (promptAt !== undefined) prompts.set(session, Math.max(promptAt, prompts.get(session) ?? 0));
      const state = of(session, at);
      const shown = () => JSON.stringify([state.name, state.contextWindow, state.used, state.ready?.is]);
      const before = shown();
      nameSeen(state, name, at);
      state.used = used;
      if (ready !== undefined && at >= (state.ready?.at ?? 0)) state.ready = { is: ready, at };
      if (contextWindow !== null && Number.isSafeInteger(contextWindow) && contextWindow > 0) state.contextWindow = contextWindow;
      if (shown() === before) return;
      changed(session);
      await saved.save(state);
    },
    footerAt: (session) => footers.get(session) ?? null,
    promptAt: (session) => prompts.get(session) ?? null,
    async read({ sessionId, cwd, now, config, resolve, projectOf, rootCommit = () => null, isOpen }) {
      const none = (status: string | null = null): SourceRead => ({ facts: null, status, errors: { count: 0, first: null } });
      const state = states.get(sessionId);
      if (!state?.prompted) return { ...none(), unstarted: true };
      const home = await resolve(cwd);
      // A folder git can't place that holds repos: the session stays in its own room, whichever it works in.
      const workspace = !home && (await isWorkspace(cwd, now, config));
      const where = home ?? (workspace ? { toplevel: normalize(cwd), commonDir: "", branch: null } : null);
      if (!where) return none(`git could not place ${normalize(cwd)}`);
      const place = createAttribution({
        folder: cwd,
        where: home,
        resolve,
        projectOf,
        rootCommit,
        stat: (p) => io.stat(p),
        realpath: (p) => (io.realpath ? io.realpath(p) : p),
        cache: places,
        now,
      });
      return { ...none(), facts: await sessionFacts(state, now, config, where, place, await wasHere(state, cwd, home, resolve), isOpen), workspace, edited: place.edited, ...(state.forkedFrom && { copiedFrom: state.forkedFrom.sessions }) };
    },
    state: (session) => states.get(session) ?? null,
    async lead(session) {
      const config = await loadConfig();
      const state = states.get(session);
      if (!state?.folder) return null;
      const lead = leadOf(state);
      return { cwd: state.folder, working: leadWorking(state, Date.now(), config), compacted: lead.compacted, context: lead.tokens?.context ?? 0, lastActive: lead.lastAt };
    },
    model(session) {
      const state = states.get(session);
      return (state && leadOf(state).tokens?.model) ?? null;
    },
    editedFiles: (session) => [...(states.get(session)?.edited ?? [])].reverse(),
    hasTurns(session) {
      const state = states.get(session);
      return !state || state.prompted || state.used !== false;
    },
    isNew(session) {
      const state = states.get(session);
      return !!state && !state.prompted && (state.used === null ? state.fromStart : !state.used);
    },
    folders: () =>
      [...states.values()]
        .flatMap((s) => (s.folder && s.prompted ? [{ session: s.id, cwd: s.folder, at: s.lastAt }] : []))
        .sort((a, b) => b.at - a.at),
    notes: (session) => states.get(session)?.notes ?? { waiting: [], queued: [] },
    async keepNotes(session, notes) {
      // One that has just opened may have a note before anything is heard of it.
      const state = of(session, Date.now());
      state.notes = notes;
      await saved.save(state);
    },
    onChange: (listener) => void listeners.push(listener),
  };
}
