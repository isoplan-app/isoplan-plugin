// Reads what is new in one transcript into its session's state. A transcript is only ever added to,
// so it is read on from where it stopped, and one whose size and write time are as they were isn't
// opened. One written anew (it is shorter, or what came before the read position is different) is
// read from its start again, and only what is newer than what was counted adds to the count: what it
// no longer holds happened all the same, and a day once counted keeps its date.

import fs from "node:fs/promises";
import { localDay } from "../day.js";
import type { Day } from "../types.js";
import { foldLine, type FoldContext } from "./fold-line.js";
import { eachLine, tailBefore } from "./lines.js";
import type { Cursor } from "./state.js";
import type { Transcript } from "./transcripts.js";

const TYPE = Buffer.from('"type":"');

/**
 * Reads on in `file`. `own` when it turned out to be a session of Isoplan's own. A line in a shape
 * this doesn't know stops the read there (`cursor.stoppedOn`), to go on from that line once a later
 * version knows it; one from before `completeFrom` is stepped over, since its day isn't shown. `cut`
 * when it was out of time first: the next count goes on from there.
 */
export async function readTranscript(file: Transcript, context: Omit<FoldContext, "cursor" | "lead">, completeFrom: Day, outOfTime: () => boolean): Promise<"read" | "own" | "cut"> {
  const { session } = context;
  const st = await fs.stat(file.path);
  const cursor: Cursor = (session.files[file.name] ??= { offset: 0, size: -1, mtimeMs: 0, tail: "", lastAt: 0 });
  if (st.size === cursor.size && st.mtimeMs === cursor.mtimeMs && !cursor.stoppedOn) return "read";
  const handle = await fs.open(file.path, "r");
  try {
    if (cursor.offset > 0 && (st.size < cursor.offset || (await tailBefore(handle, cursor.offset)) !== cursor.tail)) {
      cursor.offset = 0;
      cursor.countedUpTo = Math.max(cursor.countedUpTo ?? 0, cursor.lastAt);
    }
    delete cursor.stoppedOn;
    let own = false;
    let isCut = false;
    let checked = cursor.offset > 0;
    const c: FoldContext = { ...context, cursor, lead: file.lead };
    // With no day of its own, the line is from between the newest one read and the file's last write.
    const stopOn = (day: Day | null): boolean => {
      if ((day ?? localDay(st.mtimeMs)) < completeFrom) return true;
      const read = localDay(cursor.lastAt || st.mtimeMs);
      cursor.stoppedOn = day ?? (read < completeFrom ? completeFrom : read);
      return false;
    };
    await eachLine(
      handle,
      cursor.offset,
      st.size,
      (line) => {
        if (outOfTime()) {
          isCut = true;
          return false;
        }
        // Every line names its type this way; a file that doesn't start so is in a format this can't read at all.
        if (!checked) {
          checked = true;
          if (!line.includes(TYPE)) return stopOn(null);
        }
        const folded = foldLine(line, c);
        if (folded === "own") own = true;
        if (typeof folded === "object") return stopOn(folded.unknown);
        return !own;
      },
      (offset) => void (cursor.offset = offset),
    );
    if (own) return "own";
    cursor.tail = await tailBefore(handle, cursor.offset);
    // Not as it was last read, whatever its size: there is more of it to read.
    cursor.size = isCut ? -1 : st.size;
    cursor.mtimeMs = st.mtimeMs;
    return isCut ? "cut" : "read";
  } finally {
    await handle.close();
  }
}
