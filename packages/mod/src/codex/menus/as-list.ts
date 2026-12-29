// Works a menu as a numbered list, where Codex shows none worked with arrows (its approvals are off): the
// list is in the footer (`Shown.list`), and the person types a number as a prompt, which goes no further.
// The footer is small, so what a screen says beside its choices is in the line Codex shows for that prompt.
// A person with a footer of their own gets the list in the line Codex shows for such a prompt, which its
// model is never sent.
//
// A list stays open from one prompt to the next, one for each session, and only in this process: a session
// opened again has none. What is typed while one is open:
// - a number picks the choice of that number, as it was drawn: 0 is always the way out, and in the footer
//   the number after the last choice shows the next page of a long list (footer/list-page.ts);
// - one word where the menu waits for a line is that line, as typing and Enter are in Claude Code's band;
// - anything else closes the menu and goes to the model as typed.
//
// The agent can send its own session a prompt too. One that Codex says a program sent is passed by, open
// list or not. And as Codex may not say, a choice that changes a setting always waits for a code that only
// the person sees (one-time-code.ts): one try, for a short time, for that change alone.

import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { choiceOf, WAY_OUT_NUMBER } from "../../band/numbered-list.js";
import { listPages, showsWholeTitle } from "../footer/list-page.js";
import type { CodexParts } from "../parts.js";
import { commandIn, numberIn } from "../prompt/for-isoplan.js";
import type { PersonsPrompt, PromptStep, Used } from "../prompt/step.js";
import type { Thread } from "../thread/thread.js";
import { isFooterOnScreen } from "./footer-on-screen.js";
import { listScreen } from "./list-screen.js";
import { listText } from "./list-text.js";
import { isCode, looksLikeCode, oneTimeCode } from "./one-time-code.js";
import type { OpenMenu } from "./open-menu.js";
import { CODE_RAN_OUT_TEXT, CONFIRM_IN_FOOTER_TEXT, noSuchChoiceText, NOT_CONFIRMED_TEXT, NOT_HERE_TEXT, WRONG_CODE_TEXT } from "./text.js";

interface OpenList {
  menu: OpenMenu;
  /** The choice that waits for its code: the very one that was drawn, whatever the menu shows by now. */
  asked: { item: MenuItem; code: string; hasRunOut: boolean; timer: ReturnType<typeof setTimeout> } | null;
  /** A code was asked for in this list before. */
  hasAsked: boolean;
  /** What its screen had to say beside its choices the last time, which isn't said again under each thing typed. */
  told: string[];
}

const lists = new WeakMap<Thread, OpenList>();

/** The menu of `thread` changed: its list is drawn again, from its first page, or goes with it. */
export function redrawList(thread: Thread, menu: OpenMenu): void {
  const list = lists.get(thread);
  if (list?.menu !== menu) return;
  const screen = listScreen(menu);
  if (screen) thread.shown.list = { screen, page: 0, confirm: null };
  else forget(thread, list);
}

/** Closes the list that is open in `thread`, if one is. */
export const closeList = (thread: Thread): void => lists.get(thread)?.menu.close();

function forget(thread: Thread, list: OpenList): void {
  unask(thread, list);
  lists.delete(thread);
  thread.shown.list = null;
}

function unask(thread: Thread, list: OpenList): void {
  clearTimeout(list.asked?.timer);
  list.asked = null;
  if (thread.shown.list) thread.shown.list.confirm = null;
}

/** Shows `menu` as a list from now on. `said`: what the person is told beside it, and `whereText` too where the footer has the list. */
export function openAsList(parts: CodexParts, prompt: PersonsPrompt, menu: OpenMenu, said: string[], whereText: string): Promise<Used> {
  closeList(prompt.thread);
  const list: OpenList = { menu, asked: null, hasAsked: false, told: [] };
  lists.set(prompt.thread, list);
  redrawList(prompt.thread, menu);
  return answer(parts, prompt, list, said, { whereText });
}

/** What a prompt typed while a list is open does to it; null when none is, or it isn't for the list. */
export const listStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const { thread } = prompt;
    const list = lists.get(thread);
    const shown = thread.shown.list;
    if (!list || !shown || (await prompt.typedBy()) === "program") return null;
    const typed = prompt.text.trim();
    const isWord = /^\S+$/.test(typed) && !commandIn(typed);
    const number = numberIn(typed);
    const { asked } = list;
    // Good for one try, whatever was typed.
    if (asked) unask(thread, list);
    if (asked && isWord && !asked.hasRunOut) {
      if (isCode(typed, asked.code)) return pick(parts, prompt, list, asked.item);
      return answer(parts, prompt, list, [number === WAY_OUT_NUMBER ? NOT_CONFIRMED_TEXT : WRONG_CODE_TEXT]);
    }
    if (list.hasAsked && looksLikeCode(typed)) return answer(parts, prompt, list, [CODE_RAN_OUT_TEXT]);
    if (number !== null) {
      const item = choiceOf(shown.screen, number);
      if (item) return pickOrAsk(parts, prompt, list, item);
      const config = await parts.config();
      const last = shown.screen.items.length - 1;
      const pages = isFooterOnScreen(thread, config) ? listPages(shown.screen, sizeIn(config)) : 1;
      if (pages === 1 || number !== last + 1) return answer(parts, prompt, list, [noSuchChoiceText(pages === 1 ? last : last + 1)]);
      shown.page++;
      return answer(parts, prompt, list, []);
    }
    const item = isWord && list.menu.line() ? list.menu.fill(typed) : undefined;
    if (item) return pickOrAsk(parts, prompt, list, item);
    list.menu.close();
    return null;
  };

const sizeIn = ({ codexFooterRows: rows, codexFooterColumns: columns }: Awaited<ReturnType<CodexParts["config"]>>) => ({ rows, columns });

async function pickOrAsk(parts: CodexParts, prompt: PersonsPrompt, list: OpenList, item: MenuItem): Promise<Used> {
  if (item.settingChange === null) return pick(parts, prompt, list, item);
  const { thread } = prompt;
  const { codexConfirmCodeSeconds } = await parts.config();
  const timer = setTimeout(() => {
    if (list.asked) list.asked.hasRunOut = true;
    if (thread.shown.list) thread.shown.list.confirm = null;
  }, codexConfirmCodeSeconds * 1000);
  timer.unref();
  const code = oneTimeCode();
  list.asked = { item, code, hasRunOut: false, timer };
  list.hasAsked = true;
  if (thread.shown.list) thread.shown.list.confirm = { question: item.settingChange, code };
  return answer(parts, prompt, list, [], { whereText: CONFIRM_IN_FOOTER_TEXT });
}

async function pick(parts: CodexParts, prompt: PersonsPrompt, list: OpenList, item: MenuItem): Promise<Used> {
  const used = await list.menu.pick(item, prompt);
  if (used) return used;
  // Its screen may say it itself.
  const said = saidOn(list.menu.screen());
  return answer(parts, prompt, list, list.menu.kept().filter((line) => line !== said));
}

const saidOn = (screen: MenuScreen | null) => (screen?.said ? [screen.said.text, screen.said.link].filter(Boolean).join(" ") : null);

// The prompt is used up. With the list in the footer the person sees it there, and here a line on what
// they did; else all of it is in what they see of the prompt. That is for them alone: `codex exec` prints
// it to whoever ran it, which may be the agent.
async function answer(parts: CodexParts, prompt: PersonsPrompt, list: OpenList, said: string[], { whereText }: { whereText?: string } = {}): Promise<Used> {
  const { list: shown } = prompt.thread.shown;
  const person = (lines: string[]): Used => ({ to: "person", say: lines.join("\n") });
  if (!shown) return person(said.length ? said : [list.menu.leftText]);
  const config = await parts.config();
  if (isFooterOnScreen(prompt.thread, config)) {
    const { screen, confirm } = shown;
    // What is to be typed stays in the footer too, for as long as nothing is.
    const toType = screen.field?.typed === "" ? screen.field.text : null;
    const beside = [saidOn(screen), ...screen.detail, screen.link, toType].filter((line) => line !== null);
    const isNew = (line: string) => !list.told.includes(line);
    // Said here, so the footer has room for the choices, until the menu changes.
    shown.screen = { ...screen, said: null, detail: [], link: null };
    const hasOwnLine = said.length > 0 || saidOn(screen) !== null || whereText !== undefined;
    const saysTitle = !hasOwnLine || (!confirm && !showsWholeTitle(shown.screen, sizeIn(config)));
    const lines = [...(hasOwnLine ? said : []), ...(saysTitle ? [screen.title] : []), ...beside.filter(isNew), ...(whereText ? [whereText] : [])];
    if (beside.length) list.told = beside;
    return person(lines.length ? lines : [screen.title]);
  }
  if ((await prompt.typedBy()) === "person") return person([...said, listText(shown)]);
  closeList(prompt.thread);
  return person([NOT_HERE_TEXT]);
}
