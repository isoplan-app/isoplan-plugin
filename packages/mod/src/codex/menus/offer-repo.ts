// Before `$isoplan:handover`, or `$isoplan:multiplayer` with a name, in a repo that no office of this computer takes: an admin is offered to add
// it, and a member is told whom to ask, as before the same command in Claude Code (settings/menu/menu.ts's
// offerBefore). Where the offices take the repo, or can't say, the command goes on to the model as typed.

import type { CodexParts } from "../parts.js";
import { commandIn, type Command } from "../prompt/for-isoplan.js";
import type { PromptStep } from "../prompt/step.js";
import type { Thread } from "../thread/thread.js";
import { settingsMenuFor, whileOpening } from "./settings.js";
import { showMenu } from "./show-menu.js";
import { CHECKING_REPO_TEXT, TYPE_IT_AGAIN_TEXT } from "./text.js";

/** One that an office has to take the repo for; no office that has made this session multiplayer, or could, is without it. */
const isForAColleague = ({ name, args }: Command, { shown }: Thread) => name === "handover" || (name === "multiplayer" && args !== "" && !/^end$/i.test(args) && !shown.multiplayer.size);

export const offerRepoStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const command = commandIn(prompt.text);
    if (!command || !isForAColleague(command, prompt.thread) || (await prompt.typedBy()) === "program") return null;
    let isAdded = false;
    let isAnswered = false;
    const { menu, settings } = settingsMenuFor(parts, prompt, async () => {
      isAdded = true;
      // Added by a prompt of its own, from a numbered list, the command that waited is gone.
      return isAnswered ? TYPE_IT_AGAIN_TEXT : null;
    });
    const offer = await whileOpening(prompt, () => settings.offerBefore({ command: `isoplan:${command.name}`, args: command.args }), CHECKING_REPO_TEXT);
    if (offer === null) return null;
    if (!settings.isOpen()) return { to: "person", say: offer };
    const used = await showMenu(parts, prompt, menu, { inFooter: offer });
    isAnswered = true;
    return isAdded && used.to === "person" ? { to: "on", say: used.say } : used;
  };
