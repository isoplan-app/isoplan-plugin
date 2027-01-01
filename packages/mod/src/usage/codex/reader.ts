// The Codex counter (isoplan-app#531): reads Codex's own session files, only to count, and never writes to them. Codex
// deletes none by itself, so the count is complete from the oldest file seen.
//
// A file this can't read, in a shape it doesn't know or compressed where this Node can't open one, never makes for a
// guess (`unreadDays`). Last written before files it can read, as an old Codex's is, it leaves the count complete only
// from the day after, and its days and those before it are said to be unread. As new as the newest, as after an update
// of Codex, it makes the count unreadable until the file or the reader changes: the days before it stand, and from its
// day on nothing is said. A damaged file is left out with a line in the log, since one broken file says nothing about
// the rest. A count out of time stops between two files.

import { daysBefore } from "../day.js";
import type { EditedReposOptions } from "../edited-repos.js";
import type { AgentUsage, Day, Span, UsageReader } from "../types.js";
import { takeOutFrom, unreadOf } from "../unread.js";
import { addedUp, daysOf } from "./days.js";
import { zstdUnzip, type Unzip } from "./lines.js";
import { repoOfEdits } from "./placing.js";
import { earlier, readFile } from "./read-file.js";
import { sessionFiles, type SessionFile } from "./session-files.js";
import { stateFrom, type CodexState, type FileCount, type KeptFile, type Problem } from "./state.js";
import { Damaged, UnknownShape } from "./values.js";
import { daysLeftOut, isLeftOut, leavingOut, type CodexHome } from "./whose-codex.js";

export interface CodexReaderOptions extends Omit<EditedReposOptions, "remembered"> {
  /** Codex's own folders, given those of the last count. */
  homes: (counted: readonly string[]) => Promise<CodexHome[]>;
  /** The person's home folder. */
  home: string;
  /** How a compressed file is opened; null when this Node can't. */
  unzip?: Unzip | null;
}

export function codexReader({ homes: homesToCount, home, unzip = zstdUnzip, ...places }: CodexReaderOptions): UsageReader {
  return async ({ previous, log, outOfTime }): Promise<AgentUsage> => {
    const state = stateFrom(previous?.state);
    const repoOf = repoOfEdits({ ...places, remembered: state.checkouts });
    const homes = await homesToCount(state.homes);
    const files = await filesIn(homes, state);
    state.homes = homes.map((codexHome) => codexHome.path);
    let unopened = 0;

    const read = async (file: FoundFile, kept: KeptFile | undefined): Promise<KeptFile | undefined> => {
      const but = (problem: Problem): KeptFile => ({ stamp: file.stamp, home: file.home, problem, ...(kept?.count && { count: kept.count }) });
      if (file.compressed && !unzip) return { ...but("compressed"), stamp: "" };
      try {
        const count = await readFile(file, { unzip, repoOf, home });
        return count ? { stamp: file.stamp, home: file.home, count } : kept;
      } catch (err) {
        if (err instanceof UnknownShape) return but("unknown-shape");
        if (err instanceof Damaged) return but("damaged");
        unopened++; // moved a moment ago, or held by another program: what is new in it is read next time
        return kept;
      }
    };

    for (const file of files) {
      const kept = state.files[file.name];
      if (kept?.stamp === file.stamp) continue;
      if (outOfTime()) break;
      const now = await read(file, kept);
      if (now) state.files[file.name] = now;
    }

    // A deleted file's count stays; that it couldn't be read no longer matters.
    const there = new Set(files.map((file) => file.name));
    for (const [name, kept] of Object.entries(state.files)) {
      if (there.has(name)) continue;
      if (kept.count) delete kept.problem;
      else delete state.files[name];
    }

    const having = (problem: Problem) => Object.entries(state.files).filter(([, kept]) => kept.problem === problem);
    const [unknown, compressed, damaged] = [having("unknown-shape"), having("compressed"), having("damaged")];
    if (unknown.length) log(`${unknown.length} of Codex's session files are in a shape this version doesn't know`);
    if (compressed.length) log(`${compressed.length} of Codex's session files are compressed, which needs Node 22.15 or later`);
    if (damaged.length) log(`${damaged.length} of Codex's session files are damaged and left out`);
    if (unopened) log(`${unopened} of Codex's session files couldn't be read this time`);

    const counts = Object.values(state.files).flatMap((kept) => kept.count ?? []);
    // Those that leave out the same days are counted together: a session may be in one CODEX_HOME and its subagent in another.
    const leaving = new Map<ReturnType<typeof daysLeftOut>, FileCount[]>();
    for (const [name, { home, count }] of Object.entries(state.files)) {
      if (!count) continue;
      const leftOut = daysLeftOut(homes.find(({ path }) => path === home)!, name);
      leaving.set(leftOut, leaving.get(leftOut) ?? []).get(leftOut)!.push(count);
    }
    const days = addedUp([...leaving].map(([leftOut, some]) => leavingOut(leftOut, daysOf(some))));
    const written = new Map(files.map((file) => [file.name, file.written]));
    const unreadFiles = [...unknown, ...compressed].map(([name, { count }]) => ({ from: count?.replies.days.at(-1) ?? dayInName(name), to: written.get(name)! }));
    const readable = Object.values(state.files).flatMap((kept) => (kept.problem ? [] : (kept.count?.replies.days ?? [])));
    const { after, stopped } = unreadDays(unreadFiles, lastDay(readable));
    let completeFrom = firstDay(counts);
    if (completeFrom && after && completeFrom <= after) completeFrom = daysBefore(after, -1);
    const unread = unreadOf(unreadFiles, days, (day) => completeFrom !== null && day < completeFrom);
    if (!stopped) return { completeFrom, readable: true, ...(unread.length && { unread }), days, state };
    if (completeFrom && completeFrom >= stopped) completeFrom = null;
    return { completeFrom, readable: false, unread: takeOutFrom(stopped, days, unread), days, state };
  };
}

interface FoundFile extends SessionFile {
  home: string;
}

/**
 * Every session file of `homes`, each session once. One may be in two after its folder was copied: then it is the
 * one last written, as the session may have gone on in either. What `state` has of one that isn't counted here any
 * more goes from it.
 */
async function filesIn(homes: CodexHome[], state: CodexState): Promise<FoundFile[]> {
  const found = new Map<string, FoundFile>();
  for (const home of homes) {
    if (isLeftOut(home)) continue;
    for (const file of await sessionFiles(home.path)) {
      const other = found.get(file.name);
      if (daysLeftOut(home, file.name) !== "all" && (!other || file.writtenAt > other.writtenAt)) found.set(file.name, { ...file, home: home.path });
    }
  }
  for (const [name, kept] of Object.entries(state.files)) {
    // One counted before that was kept was in the only home there was then.
    kept.home = found.get(name)?.home ?? kept.home ?? homes[0]?.path;
    const home = homes.find(({ path }) => path === kept.home);
    if (!home || daysLeftOut(home, name) === "all") delete state.files[name];
  }
  return [...found.values()];
}

/** What files that can't be read leave of the count: it is complete only `after` a day, and nothing is said from the day it `stopped`. */
function unreadDays(unread: Span[], readTo: Day | null): { after: Day | null; stopped: Day | null } {
  const isOlder = ({ to }: { to: Day }) => readTo !== null && to < readTo;
  return {
    after: lastDay(unread.filter(isOlder).map((file) => file.to)),
    stopped: unread.filter((file) => !isOlder(file)).map((file) => file.from).sort()[0] ?? null,
  };
}

const lastDay = (days: Day[]): Day | null => days.reduce<Day | null>((last, day) => (last && last > day ? last : day), null);
const firstDay = (counts: FileCount[]): Day | null => counts.flatMap((count) => [count.started, ...count.replies.days]).reduce<Day | null>(earlier, null);

// `rollout-2026-12-24T21-48-46-<id>`: the day it is here when the session starts.
const dayInName = (name: string): Day => name.slice("rollout-".length, "rollout-".length + "2026-12-24".length);
