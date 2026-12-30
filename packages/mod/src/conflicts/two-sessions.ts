// Two people's sessions for the tests, each with its own clone, its own app and nothing pushed, in a
// stand-in office: what each is shown, and what its agent does.

import fs from "node:fs/promises";
import path from "node:path";
import type { ConflictMessage } from "@isoplan/protocol";
import { leadId } from "@isoplan/protocol/session-id";
import { editedKey } from "../data-layer/edited-files.js";
import { modDir } from "../data-layer/fixture.js";
import { loadPatterns } from "../runner/scan.js";
import { createEditedHere } from "./edited-here.js";
import { comparisons, git, twoClones, type Clone } from "./fixture.js";
import type { ConflictsHere } from "./here.js";
import { createConflictsInSessions, type ConflictsInSessions, type ConflictsOfSession } from "./in-sessions.js";
import type { ConflictNoteLine, ConflictNoticeLine, ConflictsLine } from "./lines.js";
import { createNotesForAgents } from "./notes-for-agents.js";
import { StandInOffice, type Side } from "./stand-in-office.js";
import { wordsForPeople } from "./words-for-people.js";

export const KEY = "ab".repeat(16);

export interface AppOptions extends Partial<Pick<ConflictsHere, "compareMs" | "comparisons" | "edited">> {}

/** One computer's app. */
export function appHere(o: AppOptions = {}): { app: ConflictsInSessions; log: string[] } {
  const log: string[] = [];
  const here: ConflictsHere = {
    comparisons: comparisons(),
    edited: createEditedHere(),
    notes: createNotesForAgents((file) => fs.readFile(path.join(modDir, file), "utf8")),
    patterns: () => loadPatterns(path.join(modDir, "secret-patterns.json"), path.join(modDir, "no-such-file"), () => {}),
    compareMs: () => 20_000,
    log: (text) => void log.push(text),
    ...o,
  };
  return { app: createConflictsInSessions(here), log };
}

export interface Session extends Side {
  clone: Clone;
  app: ConflictsInSessions;
  of: ConflictsOfSession;
  lines: (ConflictsLine | ConflictMessage)[];
  log: string[];
  /** Its agent changed the file: as the next pass over the session finds it. */
  edited(from?: string, to?: string, agent?: string): Promise<boolean>;
  /** Its app starts again, with nothing in memory, and is connected to the office, which `officeFirst` tells it how a conflict stands before it has read the session; `computerFirst`: and first as the computer of a session whose window is closed. `meanwhile` is what goes on while it is gone. */
  restarts(o?: AppOptions & { meanwhile?: () => Promise<unknown>; officeFirst?: boolean; computerFirst?: boolean }): Promise<void>;
  /** The window closes; its computer's app stays connected. */
  closes(): void;
  /** And opens again: what it was shown before isn't in it. Nothing is connected yet. */
  opensAgain(): void;
  says(said: Record<string, unknown>): Promise<{ text: string; failed?: true }>;
  /** What the agent was given, and hadn't been before: whoever gives it says so. */
  given(): Promise<string[]>;
  /** What the person was shown, in the same way. */
  read(): Promise<string[]>;
}

let calls = 0;

export async function sessionIn(office: StandInOffice, name: string, clone: Clone, o: AppOptions & { on?: { app: ConflictsInSessions; log: string[] } } = {}): Promise<Session> {
  const session = `claude-code:${name.toLowerCase()}`;
  const agents = [{ id: leadId("claude-code", name.toLowerCase()), status: "working", task: null as string | null }];
  let edits = new Map<string, { path: string; at: number }>();
  const { app, log } = o.on ?? appHere(o);
  const s = { session, person: name, agent: agents[0]!.id, clone, app, log, lines: [] as Session["lines"] } as Session;
  const attach = async (officeFirst = false) => {
    s.of = s.app.forSession(session, (line) => void s.lines.push(line));
    s.took = (message) => s.of.took(office.server, message);
    if (officeFirst) {
      s.of.connected(office.server, office.sendOf(s));
      office.tellAgain(s);
      await new Promise((resolve) => setTimeout(resolve, 300));
      return s.of.pass({ edited: edits, agents, folder: clone.dir });
    }
    const takesPart = await s.of.pass({ edited: edits, agents, folder: clone.dir });
    s.of.connected(office.server, office.sendOf(s));
    return takesPart;
  };
  s.edited = async (from, to, agent = agents[0]!.id) => {
    const at = Date.now();
    if (from !== undefined) clone.change(from, to!);
    s.agent = agent;
    if (!agents.some((a) => a.id === agent)) agents.push({ id: agent, status: "working", task: "Fix the total" });
    edits = new Map([...edits, [editedKey(agent, KEY), { path: clone.file, at }]]);
    return s.of.pass({ edited: edits, agents, folder: clone.dir });
  };
  s.restarts = async ({ officeFirst, computerFirst, meanwhile, ...again } = {}) => {
    s.took = null;
    s.of.ended();
    await meanwhile?.();
    const fresh = appHere(again);
    Object.assign(s, { app: fresh.app, log: fresh.log });
    if (computerFirst) {
      s.closed = true;
      s.took = (message) => s.app.closed(office.server, message, office.sendOf(s));
      office.tellAgain(s);
      await new Promise((resolve) => setTimeout(resolve, 300));
      s.closed = false;
    }
    await attach(officeFirst || computerFirst);
  };
  s.closes = () => {
    s.of.ended();
    s.closed = true;
    s.took = (message) => s.app.closed(office.server, message, office.sendOf(s));
  };
  s.opensAgain = () => {
    s.closed = false;
    s.lines = [];
    s.of = s.app.forSession(session, (line) => void s.lines.push(line));
    s.took = (message) => s.of.took(office.server, message);
  };
  s.says = (said) => s.app.ask(session, { do: "agree-on-conflict", key: `toolu_${++calls}`, said });
  const take = async <L extends ConflictNoteLine | ConflictNoticeLine>(type: L["type"]) => {
    const found = s.lines.filter((line): line is L => line.type === type);
    s.lines = s.lines.filter((line) => line.type !== type);
    for (const { server, id, revision } of found) await s.app.ask(session, { do: "shown", server, id, ...(revision !== undefined && { revision }) });
    return found;
  };
  s.given = async () => (await take<ConflictNoteLine>("conflict-note")).map(({ text }) => text);
  s.read = async () =>
    (await take<ConflictNoticeLine>("conflict-notice")).map((line) => {
      const { text, summary } = wordsForPeople(line);
      return summary ? `${text} | ${summary}` : text;
    });
  await attach();
  return s;
}

/** Kim, whose edit is the later one, and Sam, in clones of their own. */
export async function kimAndSam(o: AppOptions & { sam?: AppOptions } = {}, repo: Parameters<typeof twoClones>[0] = {}): Promise<{ office: StandInOffice; kim: Session; sam: Session }> {
  const office = new StandInOffice(KEY);
  const clones = twoClones(repo);
  const { sam: sams, ...kims } = o;
  return { office, kim: await sessionIn(office, "Kim", clones.kim, kims), sam: await sessionIn(office, "Sam", clones.sam, sams) };
}

/** Whether git merges what the two have, each committed on its own branch; and what it makes of the file. */
export function merges(kim: Clone, sam: Clone): { clean: boolean; text: string } {
  for (const clone of [kim, sam]) if (git(clone.dir, "status", "--porcelain")) clone.commit();
  git(kim.dir, "fetch", "-q", sam.dir, "HEAD");
  try {
    const tree = git(kim.dir, "merge-tree", "--write-tree", "HEAD", "FETCH_HEAD").split("\n")[0]!;
    return { clean: true, text: git(kim.dir, "show", `${tree}:src/cart.ts`) };
  } catch {
    return { clean: false, text: "" };
  }
}

/** Waits until `is` holds, and fails after a while. */
export async function until(is: () => unknown, what = "it", ms = 20_000): Promise<void> {
  const from = Date.now();
  while (!is()) {
    if (Date.now() - from > ms) throw new Error(`${what} didn't happen in ${ms / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
