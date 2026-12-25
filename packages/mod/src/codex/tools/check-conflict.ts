// check_conflict: whether this session's change to a file and someone else's would conflict in git
// (handoff/check-conflict.ts). Not built yet.

import { notYet, type ModelTool } from "./model-tool.js";

export const checkConflict: ModelTool = () => ({
  name: "check_conflict",
  description:
    "After an Isoplan conflict note: check in git whether your change to a file and the other one the note is about would conflict. It changes nothing in your work, and answers with the marked blocks when they would.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: "The file's path, as the note gives it." },
      branch: { type: "string", description: "The branch the other change is on, as the note gives it." },
    },
    required: ["file", "branch"],
  },
  isReadOnly: true,
  run: notYet,
});
