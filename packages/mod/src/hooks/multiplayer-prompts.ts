// The prompt files a multiplayer session's notes are made from (isoplan-app#530): prompts/multiplayer-brief.md
// whole, and the part of prompts/multiplayer-points.md for one kind of message. Each is read once, when a
// note first needs it, so a session that is never multiplayer reads none; one that can't be read leaves the
// note without its instructions, and the tools' descriptions still give the rules.

import type { Host } from "./host.js";

export const BRIEF_PROMPT = "prompts/multiplayer-brief.md";
export const POINTS_PROMPT = "prompts/multiplayer-points.md";

const read = new Map<string, string>();

/** The text of a prompt file under the plugin's folder; empty when it can't be read. */
export async function promptFile($: Host, name: string): Promise<string> {
  const have = read.get(name);
  if (have !== undefined) return have;
  try {
    const text = (await $.fs.read!($.plugin.root.replace(/\\/g, "/") + "/" + name)).replace(/\r\n/g, "\n"); // throws when the host has no fs.read
    read.set(name, text);
    return text;
  } catch {
    $.ui.log(`isoplan: ${name} couldn't be read`, { to: "debug" });
    return "";
  }
}

/** The part of a prompt file under `## heading`, without the heading; empty when it has none. */
export function partOf(text: string, heading: string): string {
  const parts = text.split(/^## +/m).slice(1);
  const part = parts.find((p) => p.split("\n", 1)[0]!.trim() === heading);
  return part === undefined ? "" : part.slice(part.indexOf("\n") + 1).trim();
}

/** `template` with each {{key}} replaced; one it has no value for is left as it is. */
export const filled = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? values[name]! : whole));
