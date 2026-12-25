// hand_over: sends the handover prepare_handover began (handoff/handover-tools.ts). Not built yet.

import { notYet, type ModelTool } from "./model-tool.js";

export const handOver: ModelTool = () => ({
  name: "hand_over",
  description:
    "Send the handover prepare_handover began, with the brief you wrote as its answer asked. It commits the tracked changes to the handover's own branch, scans the brief and the commits for secrets, pushes that branch alone and tells the office. Tell your person what it answers, word for word.",
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", description: "The handoff id prepare_handover gave." },
      to: { type: "string", description: "The same as for prepare_handover." },
      title: { type: "string", description: "One to four plain words naming the work, for people." },
      summary: { type: "string", description: "One or two plain sentences saying what they will be doing, for people: no file paths, no jargon." },
      brief: { type: "string", description: "The brief, as Markdown, for the agent that takes the work." },
      office: { type: "string", description: "The office, when prepare_handover named one." },
      push_anyway: { type: "array", items: { type: "string" }, description: "Only when your person said to push despite what the scan found: what the answer said to pass." },
    },
    required: ["id", "to", "title", "summary", "brief"],
  },
  run: notYet,
});
