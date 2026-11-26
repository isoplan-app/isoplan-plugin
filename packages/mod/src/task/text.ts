// What Isoplan says about a session started for a task reporting it (isoplan-app#360, ADR 0014): the
// report tool's description, what a call is answered, and the note its lead is woken with.

import type { Outcome, TaskReportMessage } from "@isoplan/protocol";

/** The report tool's description: the three-sentence rule, once only, and ending the turn after. */
export const REPORT_TOOL_DESCRIPTION = [
  "Report your task to your lead, once, when you are done or can't go on. It ends your attempt at the task: you can send nothing more for it.",
  "- outcome: succeeded only when the task is done; failed otherwise. Never hide a failure in the prose.",
  "- report: three sentences: what you did, what you found, what is left.",
  "- files: the files you changed, if any; pr: the pull request's link, if you opened one.",
  "Then end your turn. Never poll or wait in a loop: Isoplan wakes you with your lead's next message, if one comes.",
].join("\n");

/** What the agent is told when no office has said this session works on an attempt. */
export const NO_ATTEMPT = "This session isn't working on a task Isoplan started it for, so there is nothing to report: tell your person in your reply instead.";

/** A report the office took. */
export const reportedText = (a: { task: string; outcome: Outcome }) =>
  `Reported task ${a.task}: ${a.outcome}. Your lead is told. End your turn now, and don't poll or wait for an answer: Isoplan wakes you if your lead messages you.`;

export const notReportedText = (instead: string) => `The report wasn't sent. ${instead}`;

export const unreachableReportText = (words: string) => `The report wasn't sent: Isoplan couldn't reach the office (${words}). Try again in a minute, with the same report.`;

export const RUNNER_STOPPED_REPORT =
  "Isoplan's runner stopped before it said whether the office took the report, so it may have. Call report again with the same report: if the office took it, it says this attempt has ended.";

// What the task's state means for the lead now.
function next(m: TaskReportMessage): string {
  if (m.task.state === "done") return "The task is done.";
  if (m.task.state === "failed") return `The task failed: ${m.task.failures} attempts failed, so it can't be tried again. Tell your person, or plan the work another way.`;
  return `The task is ready for another attempt (${m.task.failures} of 3 failed): to try again, call start_session with task_id ${m.task.id}.`;
}

/** The note the lead is woken with: who reported what, the report quoted, and what it can do next. */
export function leadReportText(m: TaskReportMessage): string {
  return [
    `Isoplan: session ${m.attempt.session} reported task ${m.task.id} (attempt ${m.attempt.id}): ${m.attempt.outcome}. Its report, as it wrote it:`,
    ...m.text.split("\n").map((line) => `> ${line}`),
    ...(m.files?.length ? [`Files it changed: ${m.files.join(", ")}`] : []),
    ...(m.pr ? [`Its pull request: ${m.pr}`] : []),
    next(m),
  ].join("\n");
}
