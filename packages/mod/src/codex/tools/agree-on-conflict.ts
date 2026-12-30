// agree_on_conflict: settles a git conflict with the other agent (conflicts/agree.ts, in Isoplan's app, which
// reads the lines from the agent's own file). A subagent settles its own edit's: it asks from a process of
// its own, as its session's. Nothing is said to the person here, as they read how it ended once both agree.

import { randomUUID } from "node:crypto";
import { NOT_CONNECTED, type ConflictRequest } from "../../conflicts/request.js";
import { AGREE_TOOL, AGREE_TOOL_DESCRIPTION, AGREE_TOOL_SCHEMA } from "../../conflicts/tool-schema.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import type { ModelTool } from "./model-tool.js";
import { NO_SESSION } from "./session-call.js";

/** The app may have done it: it stopped, or the call was, before it said so. Sent twice it is one word on the conflict all the same. */
const NOT_KNOWN = "Isoplan didn't answer, so it isn't known whether this was sent. Call it once more in a minute; if that fails too, tell your person what there is to agree on, and go on with your work.";

export const agreeOnConflict: ModelTool = (parts) => ({
  name: AGREE_TOOL,
  description: AGREE_TOOL_DESCRIPTION,
  inputSchema: AGREE_TOOL_SCHEMA,
  async run(said, { thread, session, callId, signal }) {
    if (!thread || !session) return { text: NO_SESSION, failed: true };
    const request: ConflictRequest = { do: "agree-on-conflict", key: callId ?? randomUUID(), said };
    const from = await parts.askApp<PipeAnswer>({ type: "conflict", session, cwd: parts.threads.of(thread).folder ?? "", request }, "answer", signal);
    if (typeof from === "string") return { text: from === "unreachable" ? NOT_CONNECTED : NOT_KNOWN, failed: true };
    const { text, failed } = from.answer;
    return { text, ...(failed && { failed: true as const }) };
  },
});
