// Works a menu with the arrow keys: each of its screens is one of Codex's own menus (mcp/forms.ts), one
// after another inside the prompt's hook, until the person has closed it. Only a person can answer one, so
// no pick here asks for a code.

import type { MenuScreen } from "../../band/menu-screen.js";
import { oneLine } from "../../band/numbered-list.js";
import type { Form } from "../mcp/forms.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import type { LineToType, OpenMenu } from "./open-menu.js";
import { CHOOSE_TITLE } from "./text.js";

/** The title, then what came of the last pick, as the person is waiting for it. */
const messageOf = ({ title, said, detail, link }: MenuScreen, before: readonly string[]) =>
  [...before, title, ...(said ? [[said.text, said.link].filter(Boolean).join(" ")] : []), ...detail, ...(link ? [link] : [])].map(oneLine).join("\n");

/** A choice's value is its place on the screen: the screen can't change while it is shown. */
const formOf = (screen: MenuScreen, line: LineToType | null, before: readonly string[]): Form => ({
  message: messageOf(screen, before),
  // Codex's menus have either choices or a line to type, so a screen with a line is only that: Esc goes back from it.
  asks: line ? { title: line.title, typed: true } : { title: CHOOSE_TITLE, choices: screen.items.map(({ label }, i) => ({ value: String(i), label: oneLine(label) })) },
});

/**
 * Shows `menu` until it is closed. What a pick made of the prompt, null when nothing did, or "unseen" when
 * Codex showed no menu: `menu` is then still open where it was. `before`: said over the first screen.
 */
export async function workAsForms(menu: OpenMenu, prompt: PersonsPrompt, before: readonly string[] = []): Promise<Used | null | "unseen"> {
  let first = before;
  for (;;) {
    const screen = menu.screen();
    if (!screen) return null;
    const line = menu.line();
    const answer = await prompt.forms.ask(formOf(screen, line, first), prompt.signal);
    if (answer.did === "unseen") return "unseen";
    first = [];
    if (answer.did === "closed") {
      if (line && !prompt.signal.aborted) menu.back();
      else menu.close();
      continue;
    }
    const item = line ? menu.fill(answer.value) : screen.items[Number(answer.value)];
    const used = item ? await menu.pick(item, prompt) : null;
    if (used) return used;
  }
}
