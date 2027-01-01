// check_conflict: whether this session's change to a file and someone else's would conflict in git
// (handoff/check-conflict.ts).
//
// An agent held at the end of its turn, or started for a note, was told only the file, since the person
// reads that line; so it may call without a branch, and is given the note that waits for it here. A note
// given counts as told, so whatever else goes wrong, it is in the answer.

import path from "node:path";
import { checkConflict as check, type ConflictChecked } from "../../handoff/check-conflict.js";
import { settingsOf, type HandoverCall } from "../../handoff/handover-call.js";
import { CONFLICT_TOOL } from "../../hooks/conflict-notice.js";
import type { ToolAnswer } from "../mcp/tools.js";
import { waitingNotes } from "../runner-link/about-session.js";
import { textIn } from "./arguments.js";
import type { ModelTool } from "./model-tool.js";
import { inSession } from "./session-call.js";

const NO_FILE = "Give the file's path, as the note has it, as `file`.";
const NO_BRANCH = "No note waits for you, so there is no branch to check against. If the note you were given names one, call this again with it as `branch`. If it names none, carry on with care, and don't report anything.";

/** The file as the agent changed it: a note names it by its path in its repo, and the session may work in a checkout beside its own folder. */
export function whereChanged(file: string, edited: readonly string[]): string {
  if (path.isAbsolute(file)) return file;
  const plain = (p: string) => p.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase();
  return edited.find((p) => plain(p).endsWith(`/${plain(file)}`)) ?? file;
}

const inWords = (checked: ConflictChecked, file: string, branch: string): string => {
  switch (checked.result) {
    case "clean":
      return `Your change to ${file} and theirs on ${branch} don't conflict in git. Carry on, and don't report anything.`;
    case "unknown":
      return `Isoplan couldn't check ${file} against ${branch} in git. Carry on with care there, and don't report anything: only a conflict that was found is reported.`;
    case "conflict":
      return [
        `Your change to ${file} and theirs on ${branch} conflict in git. Fit your change to theirs in your own file, then call the Isoplan ${CONFLICT_TOOL} tool once.`,
        ...checked.says,
        ...(checked.blocks.length ? [`Each block where they conflict, as git merges ${checked.file}, with your lines first and theirs after "=======":`, ...checked.blocks] : []),
      ].join("\n\n");
  }
};

export const checkConflict: ModelTool = (parts) => {
  async function inGit(call: HandoverCall, file: string, branch: string): Promise<ToolAnswer> {
    const { conflictCheckSeconds } = await settingsOf(call);
    const checked = await check({ folder: call.folder, file: whereChanged(file, await call.editedFiles()), branch, run: call.run, timeoutMs: conflictCheckSeconds * 1000 });
    if (checked.result === "unknown") parts.log(`${file} couldn't be checked against ${branch}: ${checked.why}`);
    return { text: inWords(checked, file, branch) };
  }
  return {
    name: "check_conflict",
    description:
      "After an Isoplan conflict note: check in git whether your change to a file and the other one the note is about would conflict. It changes nothing in your work, and answers with the marked blocks when they would. When you were only told to check a file, call it with the file alone: it gives you the note.",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "The file's path, as the note gives it; its full path when you changed it outside this session's folder." },
        branch: { type: "string", description: "The branch the other change is on, as the note gives it." },
      },
      required: ["file"],
    },
    isReadOnly: true,
    async run(args, call) {
      const file = textIn(args, "file")?.trim();
      const branch = textIn(args, "branch")?.trim();
      const note = call.session && call.thread ? await waitingNotes(parts.askApp, call.session, call.thread) : null;
      const answer: ToolAnswer = !file ? { text: NO_FILE, failed: true } : branch ? await inSession(parts, call, (of) => inGit(of, file, branch)) : { text: note ? "" : NO_BRANCH };
      return { ...answer, text: [note, answer.text].filter(Boolean).join("\n\n") };
    },
  };
};
