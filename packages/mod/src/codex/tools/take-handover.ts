// take_handover: takes a handover into this session (handoff/handover-tools.ts). A person's own take, by a
// key or by `$isoplan:take`, is done in their prompt's hook instead (take/); the model gets here where the
// hooks don't run, or when it is given a code in other words.

import { takeHandoverTool } from "../../handoff/handover-tools.js";
import { stop } from "../../handoff/stop.js";
import { briefForLater } from "../take/after-esc.js";
import { readOldLists } from "../take/office-lists.js";
import { textIn } from "./arguments.js";
import { taking } from "./called-off.js";
import type { ModelTool } from "./model-tool.js";
import { inSession } from "./session-call.js";

export const takeHandover: ModelTool = (parts) => ({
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
  run: (args, { thread, signal, ...of }) =>
    inSession(parts, { thread, signal, ...of }, async (call) => {
      await readOldLists(call, parts.log);
      const told = await takeHandoverTool({ ...call, run: taking(call.run, signal) }, { code: textIn(args, "code"), office: textIn(args, "office") }, () => {
        if (signal.aborted) stop("The handover wasn't taken: it still waits.");
      });
      // Codex passes a stopped call's answer to nobody.
      if (signal.aborted && !told.failed && thread) briefForLater(parts, parts.threads.of(thread), told.text);
      return told;
    }),
});
