// `$isoplan:settings`, `people` and `repos`: Isoplan's settings menu (settings-menu.ts), as choices worked
// with the arrow keys where Codex shows those, else as a numbered list (show-menu.ts). Only the person
// opens it: the same command from the agent's shell is told so, and changes nothing.

import os from "node:os";
import { CODEX_WORDS } from "../../agent-words.js";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { checkReposHere } from "../../repos/check-here.js";
import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import { redrawList } from "./as-list.js";
import { settingsMenu, type CodexSettingsMenu, type SettingsMenuOptions } from "./settings-menu.js";
import { showMenu } from "./show-menu.js";
import { LIST_OPENED_TEXT, NOT_BY_THE_PERSON_TEXT, OPENING_TEXT } from "./text.js";
import { within } from "./within.js";

/** The settings menu for the session `prompt` was typed in, closed yet, drawn again in its list whenever that is open. */
export function settingsMenuFor(parts: CodexParts, { thread, folder }: PersonsPrompt, rerun: SettingsMenuOptions["rerun"]): CodexSettingsMenu {
  const made: CodexSettingsMenu = settingsMenu(parts, { thread, folder, rerun, redraw: () => redrawList(thread, made.menu) });
  return made;
}

/** Says in the footer that the settings are being read, or `doing`, for as long as `work` takes. */
export async function whileOpening<T>({ thread }: PersonsPrompt, work: () => Promise<T>, doing = OPENING_TEXT): Promise<T> {
  thread.shown.doing = doing;
  try {
    return await work();
  } finally {
    thread.shown.doing = null;
  }
}

/** What came of one that a program sent, most likely the session's own agent: the person reads that nothing was opened, and the agent what to do, with the next hook that carries text to it. */
function onlyThePerson({ thread }: PersonsPrompt): Used {
  const told = `Isoplan: ${CODEX_WORDS.settingsByThePersonAlone}`;
  if (!thread.owed.includes(told)) thread.owed.push(told);
  return { to: "person", say: NOT_BY_THE_PERSON_TEXT };
}

/** Opens the settings menu, at the part `section` names. */
export const openSettings =
  (parts: CodexParts, section: "settings" | "people"): CommandDone =>
  async (prompt) => {
    if ((await prompt.typedBy()) === "program") return onlyThePerson(prompt);
    const { menu, settings } = settingsMenuFor(parts, prompt, async () => null);
    await whileOpening(prompt, () => settings.open(section === "people" ? "people" : "home"));
    return showMenu(parts, prompt, menu, { inFooter: LIST_OPENED_TEXT });
  };

/** Checks now which offices take this repo, and opens the menu at the repos; where none does, an admin is offered to add it. */
export const checkRepos =
  (parts: CodexParts): CommandDone =>
  async (prompt) => {
    if ((await prompt.typedBy()) === "program") return onlyThePerson(prompt);
    const check = () => checked(parts, prompt.folder);
    const { menu, settings } = settingsMenuFor(parts, prompt, check);
    const offer = await whileOpening(prompt, () => settings.offerBefore({ command: "isoplan:repos", args: "" }));
    if (offer !== null) return settings.isOpen() ? showMenu(parts, prompt, menu, { inFooter: offer }) : { to: "person", say: offer };
    const [said] = await whileOpening(prompt, () => Promise.all([check(), settings.open("repos")]));
    return showMenu(parts, prompt, menu, { ...(said && { before: [said] }), inFooter: LIST_OPENED_TEXT });
  };

/** What each office says of the repo here, a line for each; null with no office, which the menu itself says. */
async function checked({ claudeDir, config, log }: CodexParts, folder: string): Promise<string | null> {
  const { codexMenuWaitSeconds } = await config();
  const asked = checkReposHere({ claudeDir, claudeJson: claudePaths(process.env, os.homedir()).json, folder, config, log, words: CODEX_WORDS });
  return within(codexMenuWaitSeconds * 1000, asked).then(
    (lines) => lines && lines.join("\n"),
    (err: unknown) => (log(`the repos couldn't be checked: ${String((err as Error)?.stack ?? err)}`), null),
  );
}
