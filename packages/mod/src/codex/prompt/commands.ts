// The commands Isoplan carries out itself, with no turn of the model's, and who does each. One it doesn't
// (`handover`) goes on to the model with its skill's text, which Codex adds (codex/skill-texts).

import { commandIn, type CommandName } from "./for-isoplan.js";
import type { PersonsPrompt, PromptStep, Used } from "./step.js";

/** Carries a command out, with what was typed after it. Null leaves it to the model and the skill's text after all. */
export type CommandDone = (prompt: PersonsPrompt, args: string) => Promise<Used | null>;

export type CommandsDoneHere = Record<Exclude<CommandName, "handover">, CommandDone>;

export const commandsStep =
  (commands: CommandsDoneHere): PromptStep =>
  (prompt) => {
    const command = commandIn(prompt.text);
    return command && command.name !== "handover" ? commands[command.name](prompt, command.args) : null;
  };
