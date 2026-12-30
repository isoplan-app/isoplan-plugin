// A prompt of a Codex session, as its person would say what they typed. Two kinds come in a form of
// Codex's own: the answer to a question the agent asked while it worked, which Codex sends it as JSON in a
// tag, and a skill picked from a list, which is a link to the skill's file on this computer. A command that
// asks Isoplan how it stands isn't said to the agent, though Codex has it when it was typed while that works.

import { asksHowItStands, commandIn } from "../../codex/prompt/for-isoplan.js";
import type { Spoken } from "../../multiplayer/conversation.js";

type Words = Pick<Spoken, "text" | "own">;

const ANSWERED = /^\s*<send_user_message_question_reply>([^]*)<\/send_user_message_question_reply>\s*$/;
const PICKED_SKILL = /\[(\$[\w:-]+)\]\([^)]*\)/g;

/** What is said in it, each apart: more than one only for the answers to several questions. */
export function typedInCodex(prompt: string): Words[] {
  const [, answered] = ANSWERED.exec(prompt) ?? [];
  const answers = answered === undefined ? null : answersIn(answered);
  if (answers) return answers;
  const command = commandIn(prompt);
  if (command && asksHowItStands(command)) return [];
  const text = prompt.replace(PICKED_SKILL, "$1").trim();
  return text ? [{ text }] : [];
}

/** As Claude Code's question dialog is read (multiplayer/conversation.ts): with several, each names its question. Null when it isn't the form expected. */
function answersIn(json: string): Words[] | null {
  let all: unknown;
  try {
    all = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(all)) return null;
  const given = (all as ({ question?: unknown; answer?: unknown } | null)[]).flatMap((one) => (typeof one?.answer === "string" && one.answer.trim() ? [{ question: typeof one.question === "string" ? one.question.trim() : "", own: one.answer.trim() }] : []));
  return given.map(({ question, own }) => ({ text: all.length === 1 || !question ? own : `${question}\n${own}`, own }));
}
