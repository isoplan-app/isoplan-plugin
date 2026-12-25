// The second step a prompt is offered to: with a handover waiting that this session can take, `1` takes
// it, `2` asks when to remind of it and `3` whether to reject it (offered.ts). A number that offers
// nothing goes on to the model.

import type { HandoverMenuItem } from "../../band/handover-menu.js";
import { CODEX_WORDS } from "../../agent-words.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import { MORE_NUMBER } from "../../band/numbered-list.js";
import { numberIn } from "../prompt/for-isoplan.js";
import type { PersonsPrompt, PromptStep, Used } from "../prompt/step.js";
import { asText, handoverQuestion, type HandoverQuestion } from "./handover-question.js";
import { offeredHandover } from "./offered.js";
import { takeForPerson } from "./take-for-person.js";

const say = (text: string): Used => ({ to: "person", say: text });
const LEFT_AS_IT_IS = "The handover still waits for you.";
const NOT_REACHED = `Isoplan isn't answering on this computer, so nothing was changed. Try again in a moment; if it stays so, ${CODEX_WORDS.installRunner}.`;

export const waitingHandoverStep = (parts: CodexParts): PromptStep => {
  // The numbered question each session was left with, by its thread.
  const open = new Map<string, HandoverQuestion>();

  /** Has Isoplan's app do what was picked, and says how it went. */
  async function act(item: HandoverMenuItem, { thread, signal }: PersonsPrompt): Promise<Used> {
    const { does } = item;
    if (does.do !== "reject" && does.do !== "remind") return say(LEFT_AS_IT_IS);
    // Asked by a session it hasn't, the app answers in words that aren't for people.
    if (thread.shown.app !== "up") return say(NOT_REACHED);
    const of = { session: thread.session };
    const said = await parts.askApp<PipeAnswer>(does.do === "reject" ? { type: "reject", ...of, id: does.id } : { type: "remind-later", ...of, ids: [does.id], until: does.choice.until(Date.now()) }, "answer", signal);
    return say(typeof said === "string" ? NOT_REACHED : said.answer.text);
  }

  async function ask(question: HandoverQuestion, prompt: PersonsPrompt): Promise<Used> {
    const { asks, items, list } = question;
    const answer = await prompt.forms.ask({ message: asks, asks: { title: "Choose", choices: items.map(({ value, label }) => ({ value, label })) } }, prompt.signal);
    if (answer.did === "closed") return say(LEFT_AS_IT_IS);
    if (answer.did === "picked") return act(items.find(({ value }) => value === answer.value)!, prompt);
    open.set(prompt.thread.id, question);
    prompt.thread.shown.list = list;
    return say(asText(question));
  }

  /** A prompt while a numbered question is open: null when it isn't an answer to it, which closes it. */
  async function answered(question: HandoverQuestion, number: number | null, prompt: PersonsPrompt): Promise<Used | null> {
    const { shown } = prompt.thread;
    const item = number === null ? undefined : question.items[number - 1];
    if (number !== null && !item) {
      if (number === MORE_NUMBER) question.list.page++;
      return say(asText(question));
    }
    open.delete(prompt.thread.id);
    shown.list = null;
    return item ? act(item, prompt) : null;
  }

  return async (prompt) => {
    const { thread } = prompt;
    const number = numberIn(prompt.text);
    const question = open.get(thread.id);
    // Another menu has taken the footer since.
    if (question && thread.shown.list !== question.list) open.delete(thread.id);
    else if (question) return answered(question, number, prompt);

    const offered = number === null ? null : offeredHandover(thread);
    const choice = offered?.choices.find((c) => c.number === number);
    if (!offered || !choice) return null;
    const { code, server, from } = offered.handover;
    if (choice.value === "take") return takeForPerson(parts, prompt, { code, office: server, from, isCommand: false });
    const asks = handoverQuestion(thread, choice.value);
    return asks && ask(asks, prompt);
  };
};
