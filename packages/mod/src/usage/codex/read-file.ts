// One session file, read from its first line to its last, into its count.

import type { Day } from "../types.js";
import { conflictsOf } from "./conflicts.js";
import { editsOf } from "./edits.js";
import { linesOf, type Unzip } from "./lines.js";
import { ownLines, type OwnLines } from "./own-lines.js";
import type { RepoOfEdit } from "./placing.js";
import { repliesOf } from "./replies.js";
import { headOf, type Head } from "./session-head.js";
import type { SessionFile } from "./session-files.js";
import { skillsOf } from "./skills.js";
import type { FileCount } from "./state.js";
import { Damaged, entryOf, UnknownShape, type Entry } from "./values.js";

/** Its count; null while it has no first line yet. Throws UnknownShape or Damaged for a file that can't be counted. */
export async function readFile(file: SessionFile, { unzip, repoOf, home }: { unzip: Unzip | null; repoOf: RepoOfEdit; home: string }): Promise<FileCount | null> {
  let reading: { head: Head; own: OwnLines; replies: ReturnType<typeof repliesOf>; edits: ReturnType<typeof editsOf>; skills: ReturnType<typeof skillsOf>; conflicts: ReturnType<typeof conflictsOf> } | null = null;
  for await (const entry of entriesOf(file, unzip)) {
    if (!reading) {
      const head = headOf(entry);
      reading = { head, own: ownLines(head), replies: repliesOf(head), edits: editsOf(head.cwd, home), skills: skillsOf(), conflicts: conflictsOf() };
      continue;
    }
    const isOwn = reading.own.isOwn(entry);
    reading.replies.see(entry, reading.own.turn(), isOwn);
    if (!isOwn) continue;
    reading.edits.see(entry);
    reading.skills.see(entry);
    reading.conflicts.see(entry);
  }
  if (!reading) return null;
  const { head, replies, edits, skills, conflicts } = reading;
  const { id, kind, root, parent, byScript, started } = head;
  return { id, kind, root, parent, byScript, started, replies: replies.result(), ...(await placesOf(edits.result(), head, repoOf)), skills: skills.result(), conflicts: conflicts.result() };
}

async function* entriesOf(file: SessionFile, unzip: Unzip | null): AsyncGenerator<Entry> {
  let isFirst = true;
  try {
    for await (const { text, ended } of linesOf(file.path, file.compressed ? unzip : null)) {
      // Codex writes whole lines and compresses only finished files: a compressed one that stops mid-line was cut off.
      if (!ended && file.compressed) throw new Damaged("cut off");
      if (text === null) {
        if (isFirst) throw new UnknownShape("a first line past the cap");
        continue;
      }
      if (ended && !text.trim()) continue;
      let line: unknown;
      try {
        line = JSON.parse(text);
      } catch {
        // The last line may still be being written.
        if (!ended) return;
        throw isFirst ? new UnknownShape("a first line that isn't JSON") : new Damaged("a line that isn't JSON");
      }
      isFirst = false;
      yield entryOf(line);
    }
  } catch (err) {
    // An error with a system call is the file system's; any other of a compressed file is the unzipping's.
    if (file.compressed && !(err instanceof UnknownShape) && !(err as NodeJS.ErrnoException).syscall) throw new Damaged("can't be unzipped");
    throw err;
  }
}

async function placesOf(edits: ReadonlyMap<string, Day>, head: Head, repoOf: RepoOfEdit): Promise<Pick<FileCount, "repos" | "unplaced">> {
  const repos: Record<string, Day> = {};
  let unplaced: Day | null = null;
  for (const [file, day] of edits) {
    const placed = await repoOf(file, head);
    if (placed === "gone") unplaced = earlier(unplaced, day);
    else if (placed !== "outside") repos[placed.repo] = earlier(repos[placed.repo] ?? null, day);
  }
  return { repos, unplaced };
}

export const earlier = (a: Day | null, b: Day): Day => (a !== null && a < b ? a : b);
