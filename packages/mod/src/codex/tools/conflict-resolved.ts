// conflict_resolved: tells the person, in this session, of a conflict their agent found and settled
// (hooks/conflict-notice.ts). What a tool answers is for the model alone, so the person's line goes with
// the hook that follows the call, and the footer shows the notice in colour. Nothing is sent anywhere.
//
// What two agents settle with agree_on_conflict (isoplan-app#490) isn't its to report. Isoplan's app
// says which files those are, and with whom, since a subagent's own process is told of none; without it, all is as before.

import { isBeingSettled } from "../../conflicts/being-settled.js";
import { notReported } from "../../conflicts/tool-schema.js";
import { CONFLICT_ACK, CONFLICT_TOOL, CONFLICT_TOOL_SCHEMA, conflictReport } from "../../hooks/conflict-notice.js";
import { aboutSession } from "../runner-link/about-session.js";
import type { ModelTool } from "./model-tool.js";
import { settled } from "./settled-conflict.js";

export const conflictResolved: ModelTool = (parts) => ({
  name: CONFLICT_TOOL,
  description:
    "Report a git conflict you verified and resolved, after an Isoplan conflict note: only when check_conflict showed that your change and the other would conflict in the file, and you have fitted them together. Call it once per conflict. It shows your person a notice in this session; nothing is sent anywhere.",
  inputSchema: CONFLICT_TOOL_SCHEMA,
  isReadOnly: true,
  async run(args, call) {
    const read = conflictReport(args);
    if ("why" in read) return { text: read.why, failed: true };
    const about = call.session ? await aboutSession(parts.askApp, call.session) : null;
    if (isBeingSettled(about?.conflictFiles ?? [], read.report)) return { text: notReported(read.report.file), failed: true };
    if (call.thread) settled(parts.threads.of(call.thread), read.report);
    return { text: CONFLICT_ACK };
  },
});
