// How the read-only check (multiplayer-read-only.ts) names the command it refuses: enough for the agent to tell which
// one of a line it was and what about it, and never more of it, since the rest can hold what is nobody's business.

import { GIT_VALUED } from "./multiplayer-read-only-git.js";
import { ownValued } from "./multiplayer-read-only-packages.js";
import { firstPlain, type Args, type Simple } from "./multiplayer-read-only-words.js";

// The programs with commands of their own, each with those of its options before one that take the next word.
const WITH_COMMANDS: Record<string, readonly string[]> = { git: GIT_VALUED, gh: ["-R", "--repo"], go: ["-C"] };

/**
 * A command by its name and first words, as far as they are plain. Not an address, which can hold a password, nor a
 * file in /tmp, which can be this check's own word for a variable. `option`: one to name with it, wherever it stands.
 */
export function named({ name, args }: Pick<Simple, "name" | "args">, option: string | null = null): string {
  const valued = Object.hasOwn(WITH_COMMANDS, name) ? WITH_COMMANDS[name]! : ownValued(name);
  // What git's `-C <folder>` stands before says more than the folder does.
  const told = valued ? args.slice(Math.max(0, firstPlain(args, valued))) : args;
  const words = [name.slice(0, 40)];
  const most = told[0]?.text.startsWith("-") ? 5 : 3;
  for (const w of told) {
    if (words.length === most || !/^(?!.*:\/\/|\/tmp\b)[\w@./:=+~-]{1,40}$/.test(w.text)) break;
    words.push(w.text);
  }
  while (words.length > 1 && words.at(-1)!.startsWith("-")) words.pop();
  const said = `\`${words.join(" ").replace(/[`\s]+/g, " ").trim()}\``;
  return option === null || words.some((w) => w === option || w.startsWith(option + "=")) ? said : `${said} with \`${option}\``;
}

// No command that anyone types has more to tell apart.
const OPTIONS_AT_MOST = 20;

/**
 * The option that alone makes a refused command a change, as `-u` does `npm test -- -u`; null when it would be refused
 * without any one of them. `refused`: whether the command is, given these arguments.
 */
export function optionToBlame(args: Args, refused: (args: Args) => boolean): string | null {
  const tried = new Set<string>();
  for (const [i, { text }] of args.entries()) {
    const option = /^--?\w[\w-]{0,39}(?==|$)/.exec(text)?.[0];
    if (!option || tried.has(text)) continue;
    if (tried.size === OPTIONS_AT_MOST) break;
    tried.add(text);
    // Without the next word too, which may be its value: left alone, that could pass for the command, as in `git -C x commit`.
    if (!refused(args.filter((a) => a.text !== text)) && !refused(args.filter((_, k) => k !== i && k !== i + 1))) return option;
  }
  return null;
}
