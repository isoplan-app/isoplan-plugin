// What a person types for Isoplan rather than for the model: a number (the choice of a list, or what to do
// with a handover) or one of its commands. Codex types a plugin's skill as `$isoplan:take`.

/** Isoplan's commands in Codex: the plugin's skills (codex/skill-texts). */
export const COMMANDS = ["handover", "take", "connect", "settings", "menu", "people", "repos", "multiplayer"] as const;
export type CommandName = (typeof COMMANDS)[number];

export interface Command {
  name: CommandName;
  /** What follows it. */
  args: string;
}

/** The command a prompt starts with, when it is one of Isoplan's; null otherwise. */
export function commandIn(prompt: string): Command | null {
  // Picked from Codex's list of skills, it can come as a link to the skill's own file.
  const [, linked, plain, rest = ""] = /^\s*(?:\[\$isoplan:([\w-]+)\]\([^)]*\)|\$isoplan:([\w-]+))(?:\s+([^]*))?$/i.exec(prompt) ?? [];
  const name = COMMANDS.find((c) => c === (linked ?? plain)?.toLowerCase());
  return name ? { name, args: rest.trim() } : null;
}

/** The number a prompt is, alone; null when it is anything else. */
export function numberIn(prompt: string): number | null {
  const [, digits] = /^\s*(\d{1,3})\s*$/.exec(prompt) ?? [];
  return digits === undefined ? null : Number(digits);
}

/** Whether all of `text` is for Isoplan. `text` may be a session's name, which Codex makes from its first prompt and may cut short. */
export const isForIsoplan = (text: string): boolean => numberIn(text) !== null || /^\s*\[?\$isoplan:/i.test(text);
