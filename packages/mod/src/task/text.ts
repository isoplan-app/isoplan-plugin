// What Isoplan says about a session started for a task reporting it (isoplan-app#360, ADR 0014): the
// report tool's description, what a call is answered, and the note its lead is woken with. And of
// escalating and decision gates (isoplan-app#363): the escalate and gate tools' descriptions, the
// lead's gate for more sessions, what a call is answered, the note a lead is woken with by an
// escalation, and the one the asker is woken with once its person decided.

import type { GateMessage, Outcome, TaskEscalationMessage, TaskReportMessage } from "@isoplan/protocol";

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

/** What the agent is told when it escalates and no office has said this session works on an attempt. */
export const NO_ATTEMPT_TO_ESCALATE = "This session isn't working on a task Isoplan started it for, so it has no lead to escalate to: tell your person in your reply instead.";

/** A report the office took. */
export const reportedText = (a: { task: string; outcome: Outcome }) =>
  `Reported task ${a.task}: ${a.outcome}. Your lead is told. End your turn now, and don't poll or wait for an answer: Isoplan wakes you if your lead messages you.`;

export const notReportedText = (instead: string) => `The report wasn't sent. ${instead}`;

/** What a task's session sends through the report tool's script: a report, an escalation or a decision gate. */
export type TaskSend = "report" | "escalation" | "gate";

export const unreachableTaskText = (what: TaskSend, words: string) => `The ${what} wasn't sent: Isoplan couldn't reach the office (${words}). Try again in a minute, with the same ${what}.`;

export const unreachableReportText = (words: string) => unreachableTaskText("report", words);

export const RUNNER_STOPPED_REPORT =
  "The Isoplan app stopped before it said whether the office took the report, so it may have. Call report again with the same report: if the office took it, it says this attempt has ended.";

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

/** The escalate tool's description. */
export const ESCALATE_TOOL_DESCRIPTION = [
  "Escalate to your lead when you are blocked and it must act: something only it can change or decide, not a question words can answer (use ask_lead for that).",
  "- reason: one sentence saying what blocks you; details: what you tried and what you need, if it helps.",
  "Your task waits until your lead acts. Then end your turn. Never poll or wait in a loop: Isoplan wakes you with your lead's next message.",
].join("\n");

/** The gate tool's description, for a session started for a task. */
export const GATE_TOOL_DESCRIPTION = [
  "Put up a decision gate on your task: a choice only your person may make, such as one with risk or cost they should own. They pick one of your options on the floor; nobody can answer it with words of their own.",
  "- question: what is to be decided and why, on its own: they haven't seen this conversation.",
  "- options: 2 to 4, each a short label and, if it helps, a description of what it means.",
  "Your task is held until they pick. Then end your turn: their choice wakes you as your next turn. Never poll or wait in a loop.",
].join("\n");

/** The gate tool's description, for a lead that may start sessions: asking its person for more at once than its cap. */
export const leadGateToolDescription = (cap: number) =>
  [
    `Ask your person, at a decision gate on the floor, to let this session run more than ${cap} of its sessions at once. Only they can allow it.`,
    "- sessions: how many you want running at once; question: why, on its own: they haven't seen this conversation.",
    "Starts past your cap wait meanwhile. Then end your turn: their choice wakes you as your next turn. Never poll or wait in a loop.",
  ].join("\n");

export const escalatedText = (task: string) =>
  `Escalated task ${task} to your lead: the task waits until it acts. End your turn now, and don't poll or wait: Isoplan wakes you with your lead's next message.`;

export const gatedText = (task: string) => `Task ${task} is held at a decision gate until your person picks an option on the floor. End your turn now, and don't poll or wait: their choice wakes you as your next turn.`;

export const leadGatedText = (sessions: number) =>
  `Your person is asked on the floor whether this session may run ${sessions} sessions at once. Until they decide, starts past your cap wait. End your turn when you have nothing else to do: their choice wakes you.`;

export const notSentText = (what: TaskSend, instead: string) => `The ${what} wasn't sent. ${instead}`;

/** The note the lead is woken with by an escalation: who is blocked and why, quoted, and what it can do. */
export function leadEscalationText(m: TaskEscalationMessage): string {
  const said = m.stop ? "Isoplan escalated for it" : "It wrote";
  return [
    `Isoplan: session ${m.attempt.session} is blocked on task ${m.task.id} (attempt ${m.attempt.id}), and you must act. ${said}:`,
    ...[m.reason, ...(m.details ? ["", m.details] : [])].flatMap((text) => text.split("\n")).map((line) => `> ${line}`),
    m.stop && m.task.state === "failed"
      ? `Its session stopped without reporting, so the task failed: ${m.task.failures} attempts failed, so it can't be tried again. Tell your person, or plan the work another way.`
      : m.stop
      ? `Its session stopped without reporting, so it can't go on: to try again, call start_session with task_id ${m.task.id}, which replaces that attempt.`
      : `To unblock it, call message with attempt_id ${m.attempt.id}. If only your person can unblock it, ask them first, then message it.`,
  ].join("\n");
}

/** The note the asker is woken with once its gate ended. */
export function gateEndText(m: GateMessage): string {
  if (m.state === "dropped") return `Isoplan: your decision gate${m.task ? ` on task ${m.task}` : ""} was dropped: ${m.note ?? "nobody can open it now."}`;
  if (m.sessions !== undefined) {
    return m.cap !== undefined && m.cap >= m.sessions
      ? `Isoplan: ${m.by ?? "your person"} allowed this session ${m.sessions} sessions at once ("${m.choice}"). Starts that waited go as that allows.`
      : `Isoplan: ${m.by ?? "your person"} kept this session to ${m.cap ?? "its cap of"} sessions at once ("${m.choice}"). Plan the work within that.`;
  }
  return `Isoplan: ${m.by ?? "your person"} decided your gate on task ${m.task}: "${m.choice}". Go on with the task as that says.`;
}

/** What the Isoplan app holds while the office can't be reached (isoplan-app#356, runner/outbox.ts). */
export type HeldKind = TaskSend | "question" | "answer" | "message" | MultiplayerHeldKind;
/** What it holds of a multiplayer session (isoplan-app#530, multiplayer/send.ts). */
export type MultiplayerHeldKind = "invitation" | "brief" | "outcome" | "end of the multiplayer session";

const HELD_THEN: Record<HeldKind, string> = {
  report: "End your turn now: if the office refuses it, Isoplan wakes you with why.",
  escalation: "End your turn now: Isoplan wakes you with your lead's next message, or with why if the office refuses it.",
  gate: "End your turn now: your person's choice wakes you once they made it, or Isoplan wakes you with why if the office refuses it.",
  question: "End your turn now: Isoplan wakes you with the answer, or with why if the office refuses it.",
  answer: "Carry on: if the office refuses it, Isoplan tells you why.",
  message: "Carry on, and end your turn when you have nothing else to do: if the office refuses it, Isoplan tells you why.",
  invitation: "Isoplan has told your person so. Carry on: if the office refuses it, Isoplan tells you why.",
  brief: "Carry on: if the office refuses it, Isoplan tells you why.",
  outcome: "The one who sent the message is told only then, so don't say that they know. Carry on: if the office refuses it, Isoplan tells you why.",
  "end of the multiplayer session": "Carry on.",
};

/** What the agent does while an outcome is held that puts the message to its person (isoplan-app#530): they can be asked without the office. */
export const HELD_FOR_ITS_PERSON =
  "The one who sent the message is told only then, so don't say that they know. This one is your person's to decide or answer: ask them now, and leave the parts it touches alone until they answer. If the office refuses it, Isoplan tells you why.";

/** What the agent is told of a message the Isoplan app holds: it goes once the office can be reached, so don't send it again. */
export const heldText = (what: HeldKind, then = HELD_THEN[what]) =>
  `The office can't be reached just now, so the Isoplan app on this computer holds your ${what} and sends it once it can, as this same call. Don't send it again. ${then}`;

/** The note the agent is woken with when the office refused a message the Isoplan app held. */
export const heldRefusedText = (what: HeldKind, said: string) => `Isoplan: the office refused your ${what} that the Isoplan app held while the office couldn't be reached. It said:\n> ${said.split("\n").join("\n> ")}`;
