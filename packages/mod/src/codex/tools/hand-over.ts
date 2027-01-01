// hand_over: sends the handover prepare_handover began (handoff/handover-tools.ts).

import { handOverTool } from "../../handoff/handover-tools.js";
import { textIn, textsIn } from "./arguments.js";
import { handingOver } from "./called-off.js";
import type { ModelTool } from "./model-tool.js";
import { inSession } from "./session-call.js";

export const handOver: ModelTool = (parts) => ({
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
  run: (args, { signal, ...of }) =>
    inSession(parts, { signal, ...of }, (call) =>
      handOverTool(
        { ...call, run: handingOver(call.run, signal) },
        {
          id: textIn(args, "id"),
          to: textIn(args, "to"),
          title: textIn(args, "title"),
          summary: textIn(args, "summary"),
          brief: textIn(args, "brief"),
          office: textIn(args, "office"),
          push_anyway: textsIn(args, "push_anyway"),
        },
      ),
    ),
});
