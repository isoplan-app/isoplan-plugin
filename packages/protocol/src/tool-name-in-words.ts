import toolNamesInWords from "./tool-names-in-words.json" with { type: "json" };

// A tool's name as a person reads it, never its code name, wherever Isoplan shows one: the check's
// words, the builder page and the runner.

const BUILT_IN_WORDS: Readonly<Record<string, string>> = toolNamesInWords.words;
const McpToolName = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)$/;
const SkillToolName = /^Skill\(([^()]+)\)$/;

const spaced = (name: string) => name.replace(/[_-]+/g, " ").trim();
const capitalised = (words: string) => words.replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase());

/**
 * A tool's name as a person reads it: `mcp__<server>__<tool>` as "<tool's words> (<server's words>)",
 * such as "send message (Gmail)" (a leading `claude_ai_` dropped, `_` and `-` as spaces, the server's
 * words capitalised); `Skill(x)` as "the skill x"; a built-in from tool-names-in-words.json, such as
 * "Web pages" for WebFetch; anything else as given.
 */
export function toolNameInWords(name: string): string {
  const mcp = McpToolName.exec(name);
  if (mcp) return `${spaced(mcp[2]!)} (${capitalised(spaced(mcp[1]!.replace(/^claude_ai_/i, "")))})`;
  const skill = SkillToolName.exec(name);
  if (skill) return `the skill ${skill[1]}`;
  return Object.hasOwn(BUILT_IN_WORDS, name) ? BUILT_IN_WORDS[name]! : name;
}
