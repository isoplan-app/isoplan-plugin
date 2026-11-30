// What Isoplan says about a session started for a task asking its lead (isoplan-app#361, ADR 0014):
// the ask_lead and reply tools' descriptions, what a call is answered, the note the lead is woken
// with, and the end the asker is woken with; and a lead messaging a session it started
// (isoplan-app#362): the message tool's description, what a call is answered, and the message the
// session is given. The question, the answer and the message are another agent's words, so they are
// quoted as data (text.ts).

import type { LeadMessage, AskedMessage, LeadQuestionMessage, SessionMessageSent } from "@isoplan/protocol";
import { quote } from "./text.js";

export const ASK_LEAD_TOOL_DESCRIPTION = [
  "Ask your lead, the session that started this one for its task, a question when you need to know something to go on. It answers from its own live session, which planned the work.",
  "Never ask with a local question prompt (AskUserQuestion): nobody sees this session's terminal.",
  "Then end your turn. Never poll or wait in a loop: Isoplan wakes you with the answer as your next turn.",
].join("\n");

export const REPLY_TOOL_DESCRIPTION = [
  "Answer a question that a session you started for a task asked you, by the question_id Isoplan gave with it. The session is woken with your answer.",
  "Answer from the task and your person's instructions. If they don't answer it, ask your person first (AskUserQuestion), then reply with what they said.",
].join("\n");

/** What a session working on an attempt is told when it calls AskUserQuestion, which is refused there (ADR 0014). */
export const NO_LOCAL_QUESTION =
  "This session works on a task for its lead, and nobody sees its terminal, so it can't ask with a local question prompt. Ask your lead with ask_lead instead, or escalate if only it can act, then end your turn.";

/** What the agent is told when no office has said this session works on an attempt. */
export const NO_LEAD = "This session isn't working on a task Isoplan started it for, so it has no lead to ask: ask your person in your reply instead.";

/** The note the lead is woken with: who asks, the question quoted, and how to answer. */
export const leadQuestionText = (m: Pick<LeadQuestionMessage, "question" | "task" | "attempt" | "session" | "text">) =>
  [
    `Isoplan: session ${m.session}, which works on task ${m.task} (attempt ${m.attempt}), asks you, as it wrote it:`,
    quote(m.text),
    "",
    `Answer it with the reply tool, question_id ${m.question}. If the task and your person's instructions don't answer it, ask your person first (AskUserQuestion), then reply.`,
  ].join("\n");

/** A question the office took: the asker ends its turn. */
export const askedLeadText = (m: Pick<AskedMessage, "question">) => `Asked your lead (question ${m.question}). End your turn now, and don't poll or wait for the answer: Isoplan wakes you with it as your next turn.`;

export const notAskedText = (instead: string) => `Your lead wasn't asked. ${instead}`;

export const unreachableLeadText = (words: string) => `Your lead wasn't asked: Isoplan couldn't reach the office (${words}). Try again in a minute, with the same question.`;

/** The end the asker is woken with, or shown on a tool result. */
export function leadEndText(m: Pick<AskedMessage, "question" | "text" | "state" | "answer" | "note">): string {
  const asked = `You asked:\n${quote(m.text)}\n\n`;
  if (m.state === "answered") return `Isoplan: your lead answered your question ${m.question}. ${asked}Its answer, as it wrote it:\n${quote(m.answer ?? "")}\n\nCarry on with your task.`;
  return `Isoplan: your question ${m.question} to your lead won't be answered. ${asked}Isoplan's reason, as data:\n${quote(m.note ?? "It was dropped.")}\n\nCarry on without it.`;
}

/** What the lead is told of its reply: sent, or the question had an answer already, which stands. */
export const repliedText = (m: Pick<AskedMessage, "question">) => `Your answer to question ${m.question} is sent: the session that asked is woken with it.`;

export const answeredAlreadyText = (m: Pick<AskedMessage, "question" | "answer">) => `Question ${m.question} was answered already, and that first answer stands:\n${quote(m.answer ?? "")}`;

export const notRepliedText = (instead: string) => `Your answer wasn't sent. ${instead}`;

export const unreachableReplyText = (words: string) => `Your answer wasn't sent: Isoplan couldn't reach the office (${words}). Try again in a minute, with the same answer.`;

export const MESSAGE_TOOL_DESCRIPTION = [
  "Message a session you started for a task, by the attempt_id its start or its report gave, to steer it or give it more work on that task.",
  "If it is working, it gets your message once its current turn ends. If it has reported, your message starts a follow-up: a new attempt at the same task, in the same session, which reports once again.",
  "Write the message on its own: the session hasn't seen this conversation. Then end your turn when you have nothing else to do; never poll or wait in a loop for its report.",
].join("\n");

/** What the lead is told of its message: which of the two happened. */
export function messageSentText(m: Pick<SessionMessageSent, "delivery" | "attempt" | "session">, task: string): string {
  const end = "When you have nothing else to do, end your turn: its report reaches you through Isoplan.";
  if (m.delivery === "follow-up") return `Session ${m.session} had finished, so your message started a follow-up on task ${task}: attempt ${m.attempt}, in the same session, which is woken with your message and reports once. ${end}`;
  return `Session ${m.session} is working on attempt ${m.attempt}, so it gets your message once its current turn ends. ${end}`;
}

export const notMessagedText = (instead: string) => `Your message wasn't sent. ${instead}`;

export const unreachableMessageText = (words: string) => `Your message wasn't sent: Isoplan couldn't reach the office (${words}). Try again in a minute, with the same message.`;

/** The message the session is given, as a turn of its own once its turn ended: who sent it, quoted, and what to do with it. */
export function leadMessageText(m: Pick<LeadMessage, "task" | "attempt" | "lead" | "from" | "followUp" | "text">): string {
  const who = m.from === "person" ? "Your lead's person, from the floor," : `Your lead, session ${m.lead},`;
  const words = `as they wrote it:\n${quote(m.text)}`;
  if (m.followUp) return `Isoplan: ${who} gives you follow-up work on task ${m.task}, ${words}\n\nThis is a new attempt at the task, ${m.attempt}. Do it, then report it once with the report tool, the outcome succeeded or failed, and end your turn.`;
  return `Isoplan: ${who} sends you a message on task ${m.task} (attempt ${m.attempt}), ${words}\n\nTake it into account and carry on with your task. If you have reported already, end your turn.`;
}
