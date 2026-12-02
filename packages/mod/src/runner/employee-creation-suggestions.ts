// Employee creation suggestions (isoplan-app#341, E6, ADR 0013): where this computer's person
// started the same job by hand on a rhythm (jobs-started-by-hand.ts), the runner writes a job from
// those sessions on this computer (job-from-sessions-model-call.ts), checks it against the secret and
// the personal-data patterns (a match, or patterns that can't be read, makes no suggestion, logged
// with the field), and suggests making an employee, to one office: the one the employee would be
// published to. No job written, or one that didn't pass its check, is no suggestion: the skill or
// prompt is tried again `jobFromSessionsTriedAgainAfterHours` later, on its next start by hand.
//
// - Once per skill or prompt: never one an employee here does already (`anEmployeeHereDoesIt`, `employeeDoesIt`),
//   never one suggested before. Dismissed for now, it may be suggested again once its `until` has
//   passed; any other end is for good. An ended suggestion is kept 30 days, or until its `until`;
//   what one ended for good was made for is kept for good (`suggestedFor`).
// - The suggestion carries only its id, its rhythm and, for a skill, the skill's name; the job stays
//   here (employee-creation-suggestions.json), and goes to the floor only when its person opens the
//   suggestion (`employee-creation-suggestion-job-wanted`, by this runner's person), checked again
//   first.
// - It is sent after each new connection's listing there until it ended; its end deletes the job. The
//   newest matching session's status line carries it while it is open.

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PROTOCOL_VERSION, type EmployeeCreationSuggestionEndedMessage, type EmployeeCreationSuggestionJobWantedMessage, type Job, type Project } from "@isoplan/protocol";
import type { DataLayerLine } from "../lines.js";
import type { RunnerEmployeeMessage } from "../data-layer/link.js";
import type { EmployeesSettings } from "./employee.js";
import { definitionCheck } from "./employee-ties.js";
import { readJson, writeJson } from "./expert-state.js";
import type { JobFromSessions, JobFromSessionsInput } from "./job-from-sessions-model-call.js";
import type { Rhythm, StartedByHand } from "./jobs-started-by-hand.js";
import type { CheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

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
  /** The job written from its sessions: kept only here, until it ends. */
  jobFromSessions?: JobFromSessions;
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
  /** What no job could be written from, or whose job didn't pass its check, and when. */
  noJob: { startedWith: string; at: number }[];
}

export interface EmployeeCreationSuggestionsOptions {
  file: string;
  projectsDir: string;
  claudeDir: string;
  account: { id: string; name: string };
  settings: () => Promise<Pick<EmployeesSettings, "sessionsAJobIsWrittenFrom" | "jobFromSessionsTriedAgainAfterHours">>;
  /** The office an employee of this project would be published to; null when none takes it now. */
  officeFor: (project: string, cwd: string) => Promise<{ server: string; project: Project } | null>;
  /** Sends on that office's employee link while it carries the family; false when it can't now. */
  send: (server: string, m: RunnerEmployeeMessage) => boolean;
  write: (input: JobFromSessionsInput) => Promise<JobFromSessions | null>;
  check: (thing: { text: string; files: { path: string }[] }) => Promise<CheckBeforeItLeaves>;
  /** The experts the sessions asked, from the asking module's file. */
  expertsAsked: (sessions: readonly string[]) => Promise<string[]>;
  /** Whether an employee here does what its person started by hand already (`employeeDoesIt`). */
  anEmployeeHereDoesIt: (startedWith: string) => boolean;
  hooked: (session: string) => { send(line: DataLayerLine): void } | null;
  log: (text: string) => void;
  now?: () => number;
}

export interface EmployeeCreationSuggestions {
  load(): Promise<void>;
  /** What its person started by hand crossed its rhythm's threshold. */
  rhythm(startedWith: string, rhythm: Rhythm, starts: StartedByHand[]): Promise<void>;
  /** The office's employee link carries the family now: what didn't go, goes. */
  opened(server: string): void;
  ended(server: string, m: EmployeeCreationSuggestionEndedMessage): void;
  jobWanted(server: string, m: EmployeeCreationSuggestionJobWantedMessage): Promise<void>;
  /** What a suggestion was made for. */
  get(id: string): { startedWith: string } | null;
  /** The session's pipe connected afresh: it is given its open suggestion again. */
  rehooked(session: string): void;
  written(): Promise<void>;
}

/** Whether an employee's job does what its person started by hand: a skill start, when its run's or after approval's tools name that skill. */
export function employeeDoesIt(job: Pick<Job, "tools" | "afterApproval">, startedWith: string): boolean {
  if (!startedWith.startsWith("skill:")) return false;
  const skill = `skill(${startedWith.slice("skill:".length).toLowerCase()})`;
  return [...job.tools, ...(job.afterApproval?.tools ?? [])].some((t) => t.toLowerCase() === skill);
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

/** A session's first prompt and its last reply, from its transcript under projectsDir; empty when it is gone. */
async function sessionTexts(projectsDir: string, session: string): Promise<{ firstPrompt: string; finalReport: string }> {
  for (const d of await fs.readdir(projectsDir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const text = await fs.readFile(path.join(projectsDir, d.name, `${session}.jsonl`), "utf8").catch(() => null);
    if (text === null) continue;
    let firstPrompt = "";
    let finalReport = "";
    for (const line of text.split("\n")) {
      let e: { type?: string; isMeta?: boolean; message?: { content?: unknown } };
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      const content = e.message?.content;
      const said = typeof content === "string" ? content : Array.isArray(content) ? content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text as string).join("\n") : "";
      if (e.type === "user" && !e.isMeta && !firstPrompt && said.trim() && !/^\s*<(command-|local-command-)/.test(said)) firstPrompt = said.slice(0, 4000);
      if (e.type === "assistant" && said.trim()) finalReport = said.slice(0, 4000);
    }
    return { firstPrompt, finalReport };
  }
  return { firstPrompt: "", finalReport: "" };
}

export function createEmployeeCreationSuggestions(o: EmployeeCreationSuggestionsOptions): EmployeeCreationSuggestions {
  const now = o.now ?? Date.now;
  let suggestions: Suggestion[] = [];
  let suggestedFor: string[] = [];
  let noJob: SuggestionsFile["noJob"] = [];
  let writing: Promise<void> = Promise.resolve();
  const busy = new Set<string>();
  const save = () => {
    const copy: SuggestionsFile = structuredClone({ version: 1, suggestions, suggestedFor, noJob });
    writing = writing.then(() => writeJson(o.file, copy)).catch((err: Error) => o.log(`couldn't write ${o.file}: ${err.message}`));
    return writing;
  };
  const line = (x: Suggestion): DataLayerLine => ({ type: "employee-creation-suggestion", server: x.server, id: x.id, ...(x.skill && { skill: x.skill }), url: employeeCreationSuggestionUrl(x.server, x.id) });
  // Whether a suggestion still stands in the way of suggesting the same job again.
  const stands = (x: Suggestion) => !(x.ended === "dismissed" && x.until !== undefined && x.until <= now());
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
        if (Array.isArray(read.noJob)) noJob = read.noJob;
      }
      const old = suggestions.filter((x) => x.endedAt !== undefined && now() - x.endedAt >= KEPT_AFTER_IT_ENDED_MS && (x.until ?? 0) <= now());
      suggestedFor = [...new Set([...suggestedFor, ...old.filter(stands).map((x) => x.startedWith)])];
      suggestions = suggestions.filter((x) => !old.includes(x));
    },
    async rhythm(startedWith, rhythm, starts) {
      if (busy.has(startedWith) || suggestions.some((x) => x.startedWith === startedWith && stands(x)) || suggestedFor.includes(startedWith) || o.anEmployeeHereDoesIt(startedWith)) return;
      const s = await o.settings();
      noJob = noJob.filter((x) => now() - x.at < s.jobFromSessionsTriedAgainAfterHours * 3600000);
      if (noJob.some((x) => x.startedWith === startedWith)) return;
      busy.add(startedWith);
      try {
        const newest = starts[0]!;
        const office = await o.officeFor(newest.project, newest.cwd);
        if (!office) return;
        const sessions = starts.slice(0, s.sessionsAJobIsWrittenFrom);
        const skill = newest.skill;
        const skillFile = skill ? await skillText(o.claudeDir, newest.cwd, skill) : null;
        const texts = await Promise.all(sessions.map(async (s) => ({ ...(await sessionTexts(o.projectsDir, s.session)), startedAt: new Date(s.at).toISOString() })));
        const written = await o.write({ ...(skill && { skill: { name: skill, text: skillFile } }), sessions: texts, experts: await o.expertsAsked(sessions.map((s) => s.session)) });
        const id = randomBytes(12).toString("base64url");
        const hit = written ? await definitionCheck(written, o.check) : null;
        if (!written || hit) {
          o.log(`no employee creation suggestion for a job started by hand on a rhythm, tried again in ${s.jobFromSessionsTriedAgainAfterHours} hours: ${!written ? "no job could be written from its sessions" : hit === "unreadable" ? "the patterns can't be read" : hit!.why}`);
          noJob.push({ startedWith, at: now() });
          return void (await save());
        }
        // A suggestion dismissed for now whose time has passed makes way for this one.
        suggestions = suggestions.filter((x) => x.startedWith !== startedWith);
        const suggestion: Suggestion = { id, startedWith, ...(skill && { skill: skill.toLowerCase() }), rhythm, server: office.server, project: office.project.id, session: newest.session, at: now(), sent: false, jobFromSessions: written };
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
      delete x.jobFromSessions;
      void save();
      o.hooked(x.session)?.send({ type: "employee-creation-suggestion-ended", server: x.server, id: x.id });
      o.log(`the employee creation suggestion ${x.id} ended: ${m.why}${x.until ? `, until ${new Date(x.until).toISOString()}` : ""}`);
    },
    async jobWanted(server, m) {
      const answer = (made?: { key: string; subject: string; project: Project; job: Job }) => o.send(server, { type: "employee-creation-suggestion-job", v: PROTOCOL_VERSION, request: m.request, id: m.id, ...(made ?? { gone: true as const }) });
      if (m.by.id !== o.account.id) return void o.log(`${server} asked for the job of an employee creation suggestion for ${m.by.name || m.by.id}, not this runner's own account, so nothing is sent`);
      const x = suggestions.find((y) => y.id === m.id && y.server === server);
      const j = x?.jobFromSessions;
      if (!x || x.ended || !j) return void answer();
      const project = { id: x.project, name: x.project.split("/").pop() ?? x.project };
      const hit = await definitionCheck(j, o.check);
      if (hit) return (o.log(`the job of employee creation suggestion ${x.id} didn't pass its check again, so it isn't sent: ${hit === "unreadable" ? "the patterns can't be read" : hit.why}`), void answer());
      answer({ key: j.key, subject: j.subject, project, job: j.job });
    },
    get: (id) => {
      const x = suggestions.find((y) => y.id === id);
      return x ? { startedWith: x.startedWith } : null;
    },
    rehooked(session) {
      for (const x of suggestions) if (x.session === session && !x.ended && x.jobFromSessions) o.hooked(session)?.send(line(x));
    },
    written: () => writing,
  };
}

/** A skill's own file, or a command's, where it is one of the person's. */
async function skillText(claudeDir: string, cwd: string, name: string): Promise<string | null> {
  const places = [path.join(claudeDir, "skills", name, "SKILL.md"), path.join(claudeDir, "commands", `${name}.md`), path.join(cwd, ".claude", "skills", name, "SKILL.md"), path.join(cwd, ".claude", "commands", `${name}.md`)];
  for (const p of places) {
    const text = await fs.readFile(p, "utf8").catch(() => null);
    if (text !== null) return text.slice(0, 20000);
  }
  return null;
}
