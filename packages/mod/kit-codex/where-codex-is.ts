// Tells Isoplan's app on the made-up computer where Codex is, as Isoplan inside Codex does on a real one:
// it needs that to wake a session, to give it a handover's take and to ask it a question.

import { writeCodexRecord } from "../src/runner/codex-record.js";
import { getCodex } from "./get-codex.js";
import type { Computer } from "./made-up-computer.js";

export const tellWhereCodexIs = ({ claudeDir, codexHome }: Computer): Promise<void> => writeCodexRecord(claudeDir, { command: [getCodex().codex], home: codexHome });
