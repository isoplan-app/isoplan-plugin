// The commands Isoplan carries out itself, with no turn of the model's, and who does each. One it doesn't
// (`handover`, and `multiplayer` with a name) goes on to the model with its skill's text (codex/skill-texts), which
// Codex adds, or while-you-work.ts for one typed while the agent works. One that the one-time introduction is about ends it, as in Claude Code: the person has found them.

import { commandIn, type CommandName } from "./for-isoplan.js";
import type { PersonsPrompt, PromptStep, Used } from "./step.js";

/** Carries a command out, with what was typed after it. Null leaves it to the model and the skill's text after all. */
export type CommandDone = (prompt: PersonsPrompt, args: string) => Promise<Used | null>;

export type CommandsDoneHere = Record<CommandName, CommandDone>;

/** Handing over, and the settings by any of their names (introduceText, band/status-text.ts). */
const INTRODUCED = new Set<CommandName>(["handover", "settings", "menu", "people", "repos"]);

export const commandsStep =
  (commands: CommandsDoneHere): PromptStep =>
  (prompt) => {
    const command = commandIn(prompt.text);
    if (command && INTRODUCED.has(command.name)) prompt.thread.shown.isFirst = false;
    return command ? commands[command.name](prompt, command.args) : null;
  };
