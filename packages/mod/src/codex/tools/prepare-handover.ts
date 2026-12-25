// prepare_handover: what a handover would send, and how to write its brief (handoff/handover-tools.ts).

import { prepareHandoverTool } from "../../handoff/handover-tools.js";
import { textIn } from "./arguments.js";
import { handingOver } from "./called-off.js";
import type { ModelTool } from "./model-tool.js";
import { inSession } from "./session-call.js";

export const prepareHandover: ModelTool = (parts) => ({
  name: "prepare_handover",
  description:
    "Start handing this session's work over to someone in the Isoplan office, or to a new session of your person's own: only when your person asks for a handover. It checks that the office takes this repo and what would go, and answers with a handoff id and how to write the brief, which hand_over then sends. It sends nothing itself.",
  inputSchema: {
    type: "object",
    properties: {
      to: { type: "string", description: "The name or email of who takes it, as your person gave it; `me` for a new session of their own." },
      task: { type: "string", description: "Only for a new task of its own, rather than carrying this work on: the task, exactly as your person gave it." },
      office: { type: "string", description: "The office to hand over in, when an earlier answer named several." },
    },
    required: ["to"],
  },
  run: (args, { signal, ...of }) =>
    inSession(parts, { signal, ...of }, (call) => prepareHandoverTool({ ...call, run: handingOver(call.run, signal) }, { to: textIn(args, "to"), task: textIn(args, "task"), office: textIn(args, "office") })),
});
