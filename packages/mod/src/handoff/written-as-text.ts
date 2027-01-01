// A hand-over's title, summary, brief and task as the text a tool is called with, for an agent whose
// handover is tools (isoplan-app#490): nothing is written to a file, so its sandbox is never asked
// about one. prompts/brief.md asks for the title and the summary as the first lines of one text, each
// after its label, so an agent may still give them that way: with their labels on, or at the top of
// the brief. Either is taken as meant.

import fs from "node:fs/promises";
import { toSelf } from "./accepted-input.js";
import { AS_A_TOOL } from "./how-it-is-called.js";
import { removePrepareFolder, taskFileOf } from "./prepare-folder.js";
import { stop } from "./stop.js";
import { splitSummary } from "./summary.js";
import { splitTitle } from "./title.js";
import { checkedSummary, checkedTask, checkedTitle, type WrittenHandover } from "./written-handover.js";

export interface WrittenText {
  title?: string | null;
  summary?: string | null;
  brief?: string | null;
  /** Without one, the task given to prepare goes, when it was given one. */
  task?: string | null;
}

const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

/** The three parts, wherever the agent put them; one it left out is empty. */
function partsOf(written: WrittenText): { title: string; summary: string; brief: string } {
  const labelledTitle = splitTitle(written.title ?? "");
  const labelledSummary = splitSummary(written.summary ?? "");
  const title = joined(labelledTitle.title, labelledTitle.rest);
  const summary = joined(labelledSummary.summary, labelledSummary.brief);
  const text = (written.brief ?? "").trim();
  const top = splitTitle(text);
  // A brief that opens with a summary of its own, with the title and summary given apart, keeps it.
  if (top.title === null && title && summary) return { title, summary, brief: text };
  const under = splitSummary(top.rest);
  return { title: title || (top.title ?? ""), summary: summary || (under.summary ?? ""), brief: under.brief };
}

export function writtenAsText(written: WrittenText): WrittenHandover {
  const again = AS_A_TOOL.handOverAgain;
  return {
    async brief(to) {
      const { title, summary, brief } = partsOf(written);
      if (!title) stop(`There is no title. Give one to four plain words naming the work, such as "Refund button", as title and ${again}.`);
      checkedTitle(title, "The title", AS_A_TOOL);
      if (!summary) stop(`There is no summary for people. Give one or two plain sentences, with no file paths or jargon, saying what ${toSelf(to) ? "the new session" : to} will be doing, as summary and ${again}.`);
      checkedSummary(summary, "The summary", AS_A_TOOL);
      if (!brief) stop(`There is no brief: write it and ${again}.`);
      return { title, summary, brief, at: "the title, the summary or the brief" };
    },
    async task(id) {
      const given = written.task ?? (await fs.readFile(taskFileOf(id), "utf8").catch(() => null));
      return given === null ? null : { task: checkedTask(given, "The task", AS_A_TOOL), at: "the task" };
    },
    sent: (id) => removePrepareFolder(id),
  };
}
