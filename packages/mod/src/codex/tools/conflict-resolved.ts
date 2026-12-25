// conflict_resolved: tells the person, in this session, of a conflict their agent found and settled
// (hooks/conflict-notice.ts). Not built yet.

import { CONFLICT_TOOL, CONFLICT_TOOL_SCHEMA } from "../../hooks/conflict-notice.js";
import { notYet, type ModelTool } from "./model-tool.js";

export const conflictResolved: ModelTool = () => ({
  name: CONFLICT_TOOL,
  description:
    "Report a git conflict you verified and resolved, after an Isoplan conflict note: only when check_conflict showed that your change and the other would conflict in the file, and you have fitted them together. Call it once per conflict. It shows your person a notice in this session; nothing is sent anywhere.",
  inputSchema: CONFLICT_TOOL_SCHEMA,
  isReadOnly: true,
  run: notYet,
});
