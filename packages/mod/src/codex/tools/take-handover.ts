// take_handover: takes a handover into this session (handoff/handover-tools.ts). Not built yet.

import { notYet, type ModelTool } from "./model-tool.js";

export const takeHandover: ModelTool = () => ({
  name: "take_handover",
  description:
    "Take an Isoplan handover into this session with its take code: only when your person gave you the code. It checks out the handover's branch, in this folder or in a worktree beside it, and answers with the brief written for it.",
  inputSchema: {
    type: "object",
    properties: {
      code: { type: "string", description: "The take code, eight characters such as ABCD-EFGH." },
      office: { type: "string", description: "The office it comes from, when your person named one." },
    },
    required: ["code"],
  },
  run: notYet,
});
