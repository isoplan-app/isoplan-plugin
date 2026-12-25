// A hand-over's brief and task from the files the agent wrote them to, for the script
// /isoplan:handover runs. The brief file opens with the handover's title, a line starting "Title:"
// (title.ts), then its summary for people, a paragraph starting "Summary:" (summary.ts); a brief
// without either is refused, so the agent always writes them.

import fs from "node:fs/promises";
import path from "node:path";
import { toSelf } from "./accepted-input.js";
import { AS_A_SCRIPT } from "./how-it-is-called.js";
import { prepareFolder, removePrepareFolder, taskFileOf } from "./prepare-folder.js";
import { stop } from "./stop.js";
import { splitSummary } from "./summary.js";
import { splitTitle } from "./title.js";
import { checkedSummary, checkedTask, checkedTitle, type WrittenHandover } from "./written-handover.js";

export interface WrittenFiles {
  /** --brief's file; null when it wasn't given. */
  brief: string | null;
  /** --task's file, or null when it wasn't given: then the one a prepare --spin-off named goes, when it was written. */
  task: string | null;
  /** --task was given with nothing after it. */
  taskWithoutFile: boolean;
}

export function writtenInFiles(files: WrittenFiles): WrittenHandover {
  const again = AS_A_SCRIPT.handOverAgain;
  return {
    async brief(to) {
      const file = files.brief || stop("Missing --brief <file>.");
      const written = (await fs.readFile(file, "utf8").catch(() => stop(`There is no brief at ${file}: write it there first.`))).trim();
      if (!written) stop(`The brief at ${file} is empty.`);
      const { title, rest } = splitTitle(written);
      if (title === null) return stop(`The brief at ${file} has no title. Start it with a line "Title: " and one to four plain words naming the work, such as "Title: Refund button", then the "Summary: " line, and ${again}.`);
      checkedTitle(title, `The title at the top of ${file}`, AS_A_SCRIPT);
      const { summary, brief } = splitSummary(rest);
      if (summary === null) return stop(`The brief at ${file} has no summary for people. Start it with a line "Summary: " and one or two plain sentences, with no file paths or jargon, saying what ${toSelf(to) ? "the new session" : to} will be doing, then a blank line, then the brief, and ${again}.`);
      checkedSummary(summary, `The summary at the top of ${file}`, AS_A_SCRIPT);
      if (!brief) stop(`The brief at ${file} has its summary and nothing else: write the brief under it.`);
      return { title, summary, brief, at: file };
    },
    async task(id) {
      if (files.taskWithoutFile) stop("hand-over --task needs the task file.");
      const kept = taskFileOf(id);
      const file = files.task ?? (await fs.access(kept).then(() => kept, () => null));
      if (file === null) return null;
      const written = await fs.readFile(file, "utf8").catch(() => stop(`There is no task at ${file}: write it there first.`));
      return { task: checkedTask(written, `The task at ${file}`, AS_A_SCRIPT), at: file };
    },
    // A brief the agent wrote somewhere else is its own to keep.
    async sent(id) {
      if (files.brief && path.resolve(path.dirname(files.brief)) === path.resolve(prepareFolder(id))) await removePrepareFolder(id);
    },
  };
}
