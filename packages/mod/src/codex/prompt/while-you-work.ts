// A command that its agent carries out, typed while the agent works. Codex adds a skill's text to the prompt that
// begins a turn alone; this one joins the turn that runs, so the skill's text is added here.

import type { PluginFiles } from "../plugin-files.js";
import type { PersonsPrompt, Used } from "./step.js";

/** Puts `skill` (a file of the plugin's) to the agent with the prompt, for one that joins a turn; null for one that begins its own, which Codex sees to. */
export async function toldWhileYouWork(plugin: Pick<PluginFiles, "text">, prompt: PersonsPrompt, skill: string, command: string): Promise<Used | null> {
  if (!prompt.isAddedToTurn) return null;
  await prompt.tellApp?.();
  // Without the lines that name it.
  const text = plugin.text(skill).replace(/^---\r?\n[^]*?\r?\n---\r?\n/, "").trim();
  return { to: "model", context: `Isoplan: your person typed ${command} while you work. This is what it asks of you, in their words. Do it now, then go on with what you were doing.\n\n${text}` };
}
