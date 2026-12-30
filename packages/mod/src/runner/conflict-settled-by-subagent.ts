// A subagent's report of a conflict it settled, for its session. A coding agent's subagent calls Isoplan's
// tools in a process of its own, which its person's screen isn't; what the lead's process is told of it is
// taken from the subagent's own hook, which the runner hears.

import { namesFile } from "../conflicts/names-file.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { CONFLICT_TOOL, conflictReport, type ConflictReport } from "../hooks/conflict-notice.js";

const TOOL = `mcp__isoplan__${CONFLICT_TOOL}`;

/** Null for any other event, the lead's own report, and one the tool refused. `openFiles`: those the session settles with agree_on_conflict, whose people are told once both agents agree. */
export function settledBySubagent({ event, session, thread, data }: AgentEvent, openFiles: readonly string[] = []): ConflictReport | null {
  if (event !== "PostToolUse" || thread === session || data.tool_name !== TOOL) return null;
  const input: unknown = data.tool_input;
  if (typeof input !== "object" || input === null) return null;
  const read = conflictReport(input as Record<string, unknown>);
  return "report" in read && !openFiles.some((file) => namesFile(file, read.report.file)) ? read.report : null;
}
