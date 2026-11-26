// What Isoplan says about a lead starting sessions for its tasks (isoplan-app#253, ADR 0013, ADR
// 0014): the offer in the status line and the transcript, the lead's brief (the start_session tool's
// description, and a note on its next tool result once its person allowed it), and what a call is
// answered. The brief of a session started for a task is the runner's (prompts/task-session.md).

import type { LeadRightsLine } from "../lines.js";

/** The office's floor, by its data-layer address: its http address, with `/`. */
export function floorUrl(server: string): string {
  const url = new URL(server);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = url.pathname.replace(/\/data-layer\/?$/, "") + "/";
  url.search = "";
  url.hash = "";
  return url.toString();
}

const items = (n: number) => (n === 1 ? "1 open item" : `${n} open items`);

/** The offer's part of the status line, after its office's. */
export const leadOfferStatusText = (line: LeadRightsLine & { offer: { open: number } }) => `this session's plan has ${items(line.offer.open)} · let it start sessions for them: ${line.server ? floorUrl(line.server) : "on the floor"}`;

/** The offer, once, in the transcript. */
export const leadOfferTranscriptText = (line: LeadRightsLine & { offer: { open: number } }) =>
  `Isoplan: this session's plan has ${items(line.offer.open)}. It can start sessions for them, each working headless on this computer in a worktree of its own and shown on the floor. Only you can allow it, on the floor${line.server ? ` (${floorUrl(line.server)})` : ""}.`;

/** The lead's brief: what starting sessions is, the protocol's rules for a lead, and delegating by default. */
export function leadBriefText(cap: number): string {
  return [
    "Isoplan lets this session start sessions for its tasks. Each is a new Claude Code session on your person's computer, working headless in a worktree of its own, shown on the floor as started by this session.",
    "Delegate by default: plan the work, start a session for each piece of building with start_session, and review what they report. You may still make small edits yourself.",
    "- Give each session one task, written so it stands on its own: it hasn't seen this conversation. Name the tasks it must wait for in deps, by their ids.",
    `- At most ${cap} of this session's sessions run at once; a start past that waits until one of them settles. If you plan more parallel work than that, ask your person first with gate, saying how many sessions and why.`,
    "- After starting sessions, end your turn. Their questions, escalations and reports reach you through Isoplan as a turn of their own: never poll for them, and never wait in a loop.",
    "- Answer a session's question with reply, from the task and your person's instructions. If they don't answer it, ask your person first, then reply.",
    "- To steer a session, or give it more work on its task once it has reported, call message with its attempt_id: a working session gets it once its turn ends, and a finished one starts a follow-up attempt in the same session.",
    "- A session that escalates is blocked until you act: steer it with message, asking your person first if only they can unblock it. One whose session stopped without reporting is escalated by Isoplan, and the stop counts as a failed attempt: start its task again with start_session and its task_id.",
    "- A session reports once, with the outcome succeeded or failed. To try a failed task again, call start_session with its task_id; after 3 failed attempts the task fails.",
  ].join("\n");
}

/** The start_session tool's description. */
export const startToolDescription = (cap: number) => `Start a session for a task: ${leadBriefText(cap)}`;

/** What the agent is told when no office lets this session start sessions now. */
export const NOT_ALLOWED =
  "This session isn't allowed to start sessions: its person allows it from Isoplan's offer on the floor, or with Always allow my leads to start sessions in Your settings. Carry on with the work yourself, or ask your person to allow it.";

export const startedText = (a: { session: string; task: string; attempt: string | null }) =>
  `Started session ${a.session} for task ${a.task}${a.attempt ? ` (attempt ${a.attempt})` : ""}. It works headless on this computer, in a worktree of its own, and shows on the floor as started by this session. When you have nothing else to do, end your turn: its messages reach you through Isoplan.`;

export const waitingText = (a: { task: string; running: number; cap: number }) =>
  `Task ${a.task} waits: this session has ${a.running} sessions running, as many as its person allows at once (${a.cap}), and Isoplan starts it once one of them settles, then tells you. If you need more running at once, ask your person first with gate, saying how many and why.`;

export const refusedText = (a: { task: string | null; instead: string }) => `${a.task ? `Task ${a.task}: ` : ""}no session was started. ${a.instead}`;

export const RUNNER_STOPPED =
  "Isoplan's runner stopped before it said whether the session started, so it may have. Calling start_session again starts another session for a new task, so first ask your person to look on the floor for a session this one started for it.";

/** A start that waited, once it went (isoplan-app#253): the lead is woken with it. */
export const waitedStartedText = (a: { session: string; task: string; attempt: string | null }) => `Isoplan: the start that waited went. ${startedText(a)}`;

export const waitedRefusedText = (instead: string) => `Isoplan: a start that waited didn't go, so no session was started. ${instead}`;

/** A step the lead's person took on one of its tasks from the floor (isoplan-app#364): the lead is woken with it. */
export function steeredText(a: { steered: "stopped" | "cancelled" | "retried"; task: string; attempt: string | null; session: string | null }): string {
  if (a.steered === "stopped") return `Isoplan: your person stopped the session working on task ${a.task} from the floor, so no report comes from it, and the task is ready again. If it should still be done, ask your person what to change first, then start it again with start_session and its task_id.`;
  if (a.steered === "cancelled") return `Isoplan: your person cancelled task ${a.task} from the floor, and stopped its session if one was on it, so no report comes for it. Carry on without it.`;
  return `Isoplan: your person started task ${a.task} again from the floor. ${a.session ? startedText({ session: a.session, task: a.task, attempt: a.attempt }) : ""}`.trim();
}

export const unreachableText = (words: string) => `No session was started: Isoplan couldn't reach the office (${words}). Carry on with the work yourself, or try again later.`;
