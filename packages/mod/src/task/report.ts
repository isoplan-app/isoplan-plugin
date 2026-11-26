// Reporting a task (isoplan-app#360, protocol 0.16.0), as a session started for one does with its
// report tool, on the session's short link (handoff/connection.ts): one `task-message` report, under
// the tool call's id, so one sent again for the same call is answered as it stands and never taken
// twice. The office refuses a second report from the same attempt, as the first ended it.
// Escalating (isoplan-app#363) is a `task-message` escalation the same way, and a decision gate a
// `task-gate`: from a task's session on its task, with options, or from a lead for more sessions at
// once than its cap; the office answers it `gate`, open.

import {
  MAX_GATE_DESCRIPTION_LENGTH,
  MAX_GATE_LABEL_LENGTH,
  MAX_GATE_OPTIONS,
  MAX_LEAD_CAP,
  MAX_QUESTION_LENGTH,
  MAX_REPORT_FILES,
  MAX_REPORT_PATH_LENGTH,
  MAX_TASK_MESSAGE_LENGTH,
  PROTOCOL_VERSION,
  type GateMessage,
  type OfficeServerMessage,
  type Outcome,
  type TaskAnswerMessage,
  type TaskRefusedMessage,
} from "@isoplan/protocol";
import type { SideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "../ask/ask.js";
import { escalatedText, gatedText, leadGatedText, notReportedText, notSentText, reportedText, unreachableReportText, unreachableTaskText } from "./text.js";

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

export interface TaskEscalation {
  /** The tool call's id. */
  key: string;
  task: string;
  attempt: string;
  /** Its reason, in one sentence. */
  text: string;
  details?: string;
}

/** A decision gate: on `task` and `attempt`, with `options`; or, from a lead, for `sessions` at once. */
export interface TaskGate {
  /** The tool call's id. */
  key: string;
  task?: string;
  attempt?: string;
  /** Its question. */
  text: string;
  options?: { label: string; description?: string }[];
  sessions?: number;
}

/** Why an escalation can't be sent as it is, or null. */
export function checkEscalation(e: { text?: unknown; details?: unknown }): string | null {
  if (typeof e.text !== "string" || !e.text.trim()) return "Give what blocks you as `reason`, in one sentence.";
  if (e.text.trim().length > MAX_TASK_MESSAGE_LENGTH) return `That reason is too long: keep it to one sentence, under ${MAX_TASK_MESSAGE_LENGTH} characters.`;
  if (e.details !== undefined && (typeof e.details !== "string" || e.details.trim().length > MAX_TASK_MESSAGE_LENGTH)) return `Give details as text under ${MAX_TASK_MESSAGE_LENGTH} characters, or leave them out.`;
  return null;
}

/** Why a gate can't be sent as it is, or null: a task's gate needs its options, a lead's how many sessions. */
export function checkGate(g: { text?: unknown; options?: unknown; sessions?: unknown }, forSessions: boolean): string | null {
  if (typeof g.text !== "string" || !g.text.trim()) return "Give what is to be decided, and why, as `question`.";
  if (g.text.trim().length > MAX_QUESTION_LENGTH) return `That question is too long: keep it under ${MAX_QUESTION_LENGTH} characters.`;
  if (forSessions) {
    if (typeof g.sessions !== "number" || !Number.isInteger(g.sessions) || g.sessions < 2 || g.sessions > MAX_LEAD_CAP) return `Give how many sessions you want running at once as \`sessions\`, a whole number from 2 to ${MAX_LEAD_CAP}.`;
    return null;
  }
  const options = g.options;
  if (!Array.isArray(options) || options.length < 2 || options.length > MAX_GATE_OPTIONS) return `Give 2 to ${MAX_GATE_OPTIONS} options, each with a \`label\`.`;
  const labels = options.map((o) => (typeof o?.label === "string" ? o.label.trim() : ""));
  if (labels.some((l) => !l || l.length > MAX_GATE_LABEL_LENGTH)) return `Give each option a short \`label\`, under ${MAX_GATE_LABEL_LENGTH} characters.`;
  if (new Set(labels).size !== labels.length) return "Give each option a label of its own.";
  if (options.some((o) => o.description !== undefined && (typeof o.description !== "string" || o.description.trim().length > MAX_GATE_DESCRIPTION_LENGTH))) return `Keep each option's description under ${MAX_GATE_DESCRIPTION_LENGTH} characters, or leave it out.`;
  return null;
}

/** What the agent is told of its escalation: taken, or why not (`failed`). */
export async function sendEscalation(link: SideLink, e: TaskEscalation): Promise<Told> {
  const details = e.details?.trim();
  link.send({ type: "task-message", v: PROTOCOL_VERSION, key: e.key, task: e.task, attempt: e.attempt, kind: "escalation", text: e.text.trim(), ...(details && { details }) });
  const answer = await link.next(answerTo(e.key), ANSWER_MS);
  if (answer.type === "error") {
    if (answer.code === "token-expired") throw new TokenExpired(answer.message);
    return { text: unreachableTaskText("escalation", answer.message || answer.code), failed: true };
  }
  if (answer.type === "task-refused") return { text: notSentText("escalation", answer.instead), failed: true };
  return { text: escalatedText(e.task) };
}

/** What the agent is told of its gate: put up, so end your turn, or why not (`failed`). */
export async function sendGate(link: SideLink, g: TaskGate): Promise<Told> {
  const options = g.options?.map((o) => ({ label: o.label.trim(), ...(o.description?.trim() && { description: o.description.trim() }) }));
  link.send({ type: "task-gate", v: PROTOCOL_VERSION, key: g.key, question: g.text.trim(), ...(g.sessions !== undefined ? { sessions: g.sessions } : { task: g.task, attempt: g.attempt, options }) });
  const answer = await link.next((m): m is GateMessage | TaskRefusedMessage => (m.type === "gate" || m.type === "task-refused") && m.key === g.key, ANSWER_MS);
  if (answer.type === "error") {
    if (answer.code === "token-expired") throw new TokenExpired(answer.message);
    return { text: unreachableTaskText("gate", answer.message || answer.code), failed: true };
  }
  if (answer.type === "task-refused") return { text: notSentText("gate", answer.instead), failed: true };
  return { text: g.sessions !== undefined ? leadGatedText(g.sessions) : gatedText(g.task!) };
}
