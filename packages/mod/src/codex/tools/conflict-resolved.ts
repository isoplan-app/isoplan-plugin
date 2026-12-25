// conflict_resolved: tells the person, in this session, of a conflict their agent found and settled
// (hooks/conflict-notice.ts). What a tool answers is for the model alone, so the person's line goes with
// the hook that follows the call, and the footer shows the notice in colour. Nothing is sent anywhere.

import { CONFLICT_ACK, CONFLICT_TOOL, CONFLICT_TOOL_SCHEMA, conflictReport, type ConflictReport } from "../../hooks/conflict-notice.js";
import type { ModelTool } from "./model-tool.js";

/** One line, whatever the agent wrote. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

/** Whose change it clashed with: a person's agent, or as the agent was told to say it for a session of the person's own. */
const whose = (who: string) => (/^your session\b|['’]s (agent|session)$/i.test(who) ? who : `${who}'s agent`);

export const resolvedLine = ({ with: who, title, severity }: Pick<ConflictReport, "with" | "title" | "severity">): string => `Conflict resolved with ${whose(oneLine(who))} · ${oneLine(title)} · ${severity}`;

export const conflictResolved: ModelTool = (parts) => ({
  name: CONFLICT_TOOL,
  description:
    "Report a git conflict you verified and resolved, after an Isoplan conflict note: only when check_conflict showed that your change and the other would conflict in the file, and you have fitted them together. Call it once per conflict. It shows your person a notice in this session; nothing is sent anywhere.",
  inputSchema: CONFLICT_TOOL_SCHEMA,
  isReadOnly: true,
  async run(args, call) {
    const read = conflictReport(args);
    if ("why" in read) return { text: read.why, failed: true };
    if (call.thread) {
      const thread = parts.threads.of(call.thread);
      thread.shown.conflict = read.report;
      thread.toSay.push(resolvedLine(read.report));
    }
    return { text: CONFLICT_ACK };
  },
});
