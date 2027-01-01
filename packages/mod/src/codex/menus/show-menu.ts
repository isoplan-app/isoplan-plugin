// Shows a menu in the way this session can: with the arrow keys, or as a numbered list where Codex shows
// the person none of those. It is the session's approvals that decide: with them off (`never`, or its
// finer setting without menus) Codex says no to every menu before the person sees it.

import type { CodexParts } from "../parts.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import { workAsForms } from "./as-forms.js";
import { closeList, openAsList } from "./as-list.js";
import type { OpenMenu } from "./open-menu.js";

export interface HowShown {
  /** Said over the menu, and kept. */
  before?: string[];
  /** The line beside a list in the footer. */
  inFooter: string;
}

/** Shows `menu`, which is open. What became of the prompt: closed, a menu worked with the arrow keys leaves what the person is to keep of it. */
export async function showMenu(parts: CodexParts, prompt: PersonsPrompt, menu: OpenMenu, { before = [], inFooter }: HowShown): Promise<Used> {
  closeList(prompt.thread);
  if (prompt.thread.snapshot?.approvals !== "never") {
    const done = await workAsForms(menu, prompt, before);
    if (done !== "unseen") return done ?? { to: "person", say: [...before, ...menu.kept()].join("\n") || menu.leftText, ...(menu.agentGoesOn?.() && { agentGoesOn: true }) };
  }
  // Stopped, with nobody there to see a list.
  if (prompt.signal.aborted) menu.close();
  return openAsList(parts, prompt, menu, [...before, ...menu.kept()], inFooter);
}
