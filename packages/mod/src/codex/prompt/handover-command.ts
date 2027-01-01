// `$isoplan:handover` goes on to the model, which carries it out with its skill's text (codex/skills/handover). One that a
// program sent, or the agent itself, goes on as any prompt does.

import { CODEX_WORDS } from "../../agent-words.js";
import { HANDOVER_SKILL, type PluginFiles } from "../plugin-files.js";
import type { CommandDone } from "./commands.js";
import { toldWhileYouWork } from "./while-you-work.js";

export const handoverCommand =
  ({ plugin }: { plugin: Pick<PluginFiles, "text"> }): CommandDone =>
  async (prompt) =>
    prompt.isAddedToTurn && (await prompt.typedBy()) !== "program" ? toldWhileYouWork(plugin, prompt, HANDOVER_SKILL, CODEX_WORDS.handoverCommand) : null;
