// Employee creation suggestions (isoplan-app#341, E6, ADR 0013): where this computer's person
// started the same job by hand on a rhythm (jobs-started-by-hand.ts), the runner suggests making an
// employee, to one office: the one the employee would be published to. Nothing is built before the
// click (isoplan-app#458): the suggestion keeps only what it saw, what started the job, its rhythm and
// the ids of its newest `sessionsAJobIsWrittenFrom` sessions, and no model call is made for it.
//
// - Once per skill or prompt: never one an employee here does already (`anEmployeeHereDoesIt`, `employeeDoesIt`),
//   never one suggested before. Dismissed for now, it may be suggested again once its `until` has
//   passed; expired, it may be suggested again on its next start by hand; any other end is for good.
//   An ended suggestion is kept 30 days, or until its `until`; what one ended for good was made for
//   is kept for good (`suggestedFor`).
// - The suggestion carries only its id, its rhythm and, for a skill, the skill's name. No job is
//   written, so `employee-creation-suggestion-job-wanted` is answered `gone`.
// - It is sent after each new connection's listing there until it ended. The newest matching
//   session's status line carries it while it is open.

import { randomBytes } from "node:crypto";
import { PROTOCOL_VERSION, type EmployeeCreationSuggestionEndedMessage, type EmployeeCreationSuggestionJobWantedMessage, type FlowchartJob, type Job, type Project } from "@isoplan/protocol";
import type { DataLayerLine } from "../lines.js";
import type { RunnerEmployeeMessage } from "../data-layer/link.js";
import type { EmployeesSettings } from "./employee.js";
import { readJson, writeJson } from "./expert-state.js";
import type { Rhythm, StartedByHand } from "./jobs-started-by-hand.js";

const DAY = 24 * 3600000;
const KEPT_AFTER_IT_ENDED_MS = 30 * DAY;

interface Suggestion {
  id: string;
  /** What it was made for: what its person started by hand, `skill:<name>` or `prompt:<sha256>`. */
  startedWith: string;
  skill?: string;
  rhythm: Rhythm;
  server: string;
  project: string;
  /** The sessions it saw, newest first: their ids only. */
  sessions: string[];
  /** The newest matching session, whose status line carries it. */
  session: string;
  at: number;
  sent: boolean;
  ended?: EmployeeCreationSuggestionEndedMessage["why"];
  endedAt?: number;
  /** Dismissed for now: the same job may be suggested again after this. */
  until?: number;
}

interface SuggestionsFile {
  version: 1;
  suggestions: Suggestion[];
  /** What a suggestion that ended for good over 30 days ago was made for: never suggested again. */
  suggestedFor: string[];
}

export interface EmployeeCreationSuggestionsOptions {
  file: string;
  settings: () => Promise<Pick<EmployeesSettings, "sessionsAJobIsWrittenFrom">>;
  /** The office an employee of this project would be published to; null when none takes it now. */
  officeFor: (project: string, cwd: string) => Promise<{ server: string; project: Project } | null>;
  /** Sends on that office's employee link while it carries the family; false when it can't now. */
  send: (server: string, m: RunnerEmployeeMessage) => boolean;
  /** Whether an employee here does what its person started by hand already (`employeeDoesIt`). */
  anEmployeeHereDoesIt: (startedWith: string) => boolean;
  hooked: (session: string) => { send(line: DataLayerLine): void } | null;
  log: (text: string) => void;
  now?: () => number;
}

export interface EmployeeCreationSuggestionSaw {
  startedWith: string;
  skill?: string;
  rhythm: Rhythm;
  sessions: string[];
}

export interface EmployeeCreationSuggestions {
  load(): Promise<void>;
  /** What its person started by hand crossed its rhythm's threshold. */
  rhythm(startedWith: string, rhythm: Rhythm, starts: StartedByHand[]): Promise<void>;
  /** The office's employee link carries the family now: what didn't go, goes. */
  opened(server: string): void;
  ended(server: string, m: EmployeeCreationSuggestionEndedMessage): void;
  jobWanted(server: string, m: EmployeeCreationSuggestionJobWantedMessage): void;
  /** What a suggestion saw: what started the job, the skill's name for a skill, its rhythm, and its sessions' ids, newest first. */
  get(id: string): EmployeeCreationSuggestionSaw | null;
  /** The session's pipe connected afresh: it is given its open suggestion again. */
  rehooked(session: string): void;
  written(): Promise<void>;
}

/**
 * Whether an employee's job does what its person started by hand: a skill start, when a tool it may
 * use names that skill. For a job made with the card, its run's or after approval's tools; for a
 * flowchart job, its tool steps' tools and its AI steps' tools.
 */
export function employeeDoesIt(job: Pick<Job, "tools" | "afterApproval"> | Pick<FlowchartJob, "steps">, startedWith: string): boolean {
  if (!startedWith.startsWith("skill:")) return false;
  const skill = `skill(${startedWith.slice("skill:".length).toLowerCase()})`;
  const tools = "steps" in job ? job.steps.flatMap((step) => (step.kind === "ai" ? step.tools : step.kind === "tool" && step.tool ? [step.tool] : [])) : [...job.tools, ...(job.afterApproval?.tools ?? [])];
  return tools.some((t) => t.toLowerCase() === skill);
}

/** The floor's link that opens a suggestion, from the office's data-layer address. */
export function employeeCreationSuggestionUrl(server: string, id: string): string {
  const url = new URL(server);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = url.pathname.replace(/\/data-layer\/?$/, "") + "/";
  url.search = `employee-creation-suggestion=${encodeURIComponent(id)}`;
  url.hash = "";
  return url.toString();
}

export function createEmployeeCreationSuggestions(o: EmployeeCreationSuggestionsOptions): EmployeeCreationSuggestions {
  const now = o.now ?? Date.now;
  let suggestions: Suggestion[] = [];
  let suggestedFor: string[] = [];
  let writing: Promise<void> = Promise.resolve();
  const busy = new Set<string>();
  const save = () => {
    const copy: SuggestionsFile = structuredClone({ version: 1, suggestions, suggestedFor });
    writing = writing.then(() => writeJson(o.file, copy)).catch((err: Error) => o.log(`couldn't write ${o.file}: ${err.message}`));
    return writing;
  };
  const line = (x: Suggestion): DataLayerLine => ({ type: "employee-creation-suggestion", server: x.server, id: x.id, ...(x.skill && { skill: x.skill }), url: employeeCreationSuggestionUrl(x.server, x.id) });
  // Whether a suggestion still stands in the way of suggesting the same job again: not once it
  // expired, nor once a dismissal for now has passed.
  const stands = (x: Suggestion) => x.ended !== "expired" && !(x.ended === "dismissed" && x.until !== undefined && x.until <= now());
  const send = (x: Suggestion) => {
    if (x.sent || x.ended) return;
    if (o.send(x.server, { type: "employee-creation-suggestion", v: PROTOCOL_VERSION, id: x.id, rhythm: x.rhythm, ...(x.skill && { skill: x.skill }), at: new Date(x.at).toISOString() })) {
      x.sent = true;
      void save();
    }
  };

  return {
    async load() {
      const read = (await readJson(o.file)) as Partial<SuggestionsFile> | null;
      if (read?.version === 1) {
        if (Array.isArray(read.suggestions)) suggestions = read.suggestions;
        if (Array.isArray(read.suggestedFor)) suggestedFor = read.suggestedFor;
      }
      // One kept by a runner that wrote a job before the click: the job goes, the session it named stays.
      for (const x of suggestions as (Suggestion & { jobFromSessions?: unknown })[]) {
        delete x.jobFromSessions;
        x.sessions ??= [x.session];
      }
      const old = suggestions.filter((x) => x.endedAt !== undefined && now() - x.endedAt >= KEPT_AFTER_IT_ENDED_MS && (x.until ?? 0) <= now());
      suggestedFor = [...new Set([...suggestedFor, ...old.filter(stands).map((x) => x.startedWith)])];
      suggestions = suggestions.filter((x) => !old.includes(x));
    },
    async rhythm(startedWith, rhythm, starts) {
      if (busy.has(startedWith) || suggestions.some((x) => x.startedWith === startedWith && stands(x)) || suggestedFor.includes(startedWith) || o.anEmployeeHereDoesIt(startedWith)) return;
      busy.add(startedWith);
      try {
        const newest = starts[0]!;
        const office = await o.officeFor(newest.project, newest.cwd);
        if (!office) return;
        const s = await o.settings();
        // A suggestion that expired, or was dismissed for now and whose time has passed, makes way for this one.
        suggestions = suggestions.filter((x) => x.startedWith !== startedWith);
        const suggestion: Suggestion = {
          id: randomBytes(12).toString("base64url"),
          startedWith,
          ...(newest.skill && { skill: newest.skill.toLowerCase() }),
          rhythm,
          server: office.server,
          project: office.project.id,
          sessions: starts.slice(0, s.sessionsAJobIsWrittenFrom).map((x) => x.session),
          session: newest.session,
          at: now(),
          sent: false,
        };
        suggestions.push(suggestion);
        await save();
        o.log(`suggests making an employee on ${office.server}: the same job was started by hand on ${rhythm.kind === "days" ? `${rhythm.days} of the last 7 days` : `each of the last ${rhythm.weeks} weeks`}`);
        send(suggestion);
        o.hooked(suggestion.session)?.send(line(suggestion));
      } finally {
        busy.delete(startedWith);
      }
    },
    opened(server) {
      for (const x of suggestions) if (x.server === server && !x.ended) (x.sent = false), send(x);
    },
    ended(server, m) {
      const x = suggestions.find((y) => y.id === m.id && y.server === server);
      if (!x || x.ended) return;
      x.ended = m.why;
      x.endedAt = now();
      if (m.why === "dismissed" && m.until) x.until = Date.parse(m.until);
      void save();
      o.hooked(x.session)?.send({ type: "employee-creation-suggestion-ended", server: x.server, id: x.id });
      o.log(`the employee creation suggestion ${x.id} ended: ${m.why}${x.until ? `, until ${new Date(x.until).toISOString()}` : ""}`);
    },
    jobWanted(server, m) {
      // Nothing is written before the click, so there is no job to send.
      o.send(server, { type: "employee-creation-suggestion-job", v: PROTOCOL_VERSION, request: m.request, id: m.id, gone: true });
    },
    get: (id) => {
      const x = suggestions.find((y) => y.id === id);
      return x ? { startedWith: x.startedWith, ...(x.skill && { skill: x.skill }), rhythm: x.rhythm, sessions: x.sessions } : null;
    },
    rehooked(session) {
      for (const x of suggestions) if (x.session === session && !x.ended) o.hooked(session)?.send(line(x));
    },
    written: () => writing,
  };
}
