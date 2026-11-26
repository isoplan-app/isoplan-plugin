// Reporting a task (isoplan-app#360, protocol 0.16.0), as a session started for one does with its
// report tool, on the session's short link (handoff/connection.ts): one `task-message` report, under
// the tool call's id, so one sent again for the same call is answered as it stands and never taken
// twice. The office refuses a second report from the same attempt, as the first ended it.

import { MAX_REPORT_FILES, MAX_REPORT_PATH_LENGTH, MAX_TASK_MESSAGE_LENGTH, PROTOCOL_VERSION, type OfficeServerMessage, type Outcome, type TaskAnswerMessage, type TaskRefusedMessage } from "@isoplan/protocol";
import type { SideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "../ask/ask.js";
import { notReportedText, reportedText, unreachableReportText } from "./text.js";

const ANSWER_MS = 20000;

export interface TaskReport {
  /** The tool call's id. */
  key: string;
  task: string;
  attempt: string;
  outcome: Outcome;
  text: string;
  files?: string[];
  pr?: string;
}

/** Why a report can't be sent as it is, or null. */
export function checkReport(r: { outcome?: unknown; text?: unknown; files?: unknown; pr?: unknown }): string | null {
  if (r.outcome !== "succeeded" && r.outcome !== "failed") return "Give the outcome as succeeded, when the task is done, or failed.";
  if (typeof r.text !== "string" || !r.text.trim()) return "Give the report in three sentences: what you did, what you found, what is left.";
  if (r.text.trim().length > MAX_TASK_MESSAGE_LENGTH) return `That report is too long: keep it to three sentences, under ${MAX_TASK_MESSAGE_LENGTH} characters.`;
  if (r.files !== undefined && (!Array.isArray(r.files) || r.files.length > MAX_REPORT_FILES || r.files.some((f) => typeof f !== "string" || !f.trim() || f.length > MAX_REPORT_PATH_LENGTH))) {
    return `Give files as a list of at most ${MAX_REPORT_FILES} paths, or leave it out.`;
  }
  if (r.pr !== undefined && (typeof r.pr !== "string" || !/^https?:\/\/\S+$/.test(r.pr) || r.pr.length > MAX_REPORT_PATH_LENGTH)) return "Give pr as the pull request's http link, or leave it out.";
  return null;
}

const answerTo = (key: string) => (m: OfficeServerMessage): m is TaskAnswerMessage | TaskRefusedMessage => (m.type === "task" || m.type === "task-refused") && m.key === key;

/** What the agent is told of its report: taken, or why not (`failed`). */
export async function sendReport(link: SideLink, r: TaskReport): Promise<Told> {
  link.send({
    type: "task-message",
    v: PROTOCOL_VERSION,
    key: r.key,
    task: r.task,
    attempt: r.attempt,
    kind: "report",
    outcome: r.outcome,
    text: r.text.trim(),
    ...(r.files?.length && { files: r.files.map((f) => f.trim()) }),
    ...(r.pr !== undefined && { pr: r.pr }),
  });
  const answer = await link.next(answerTo(r.key), ANSWER_MS);
  if (answer.type === "error") {
    if (answer.code === "token-expired") throw new TokenExpired(answer.message);
    return { text: unreachableReportText(answer.message || answer.code), failed: true };
  }
  if (answer.type === "task-refused") return { text: notReportedText(answer.instead), failed: true };
  return { text: reportedText({ task: r.task, outcome: r.outcome }) };
}
