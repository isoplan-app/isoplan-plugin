// What the read-only check (multiplayer-read-only.ts) and its parts share: a command as its words, what one
// would change, and how its options are told from what it is given.

import type { ShellCommand, Word } from "../data-layer/shell-writes.js";

export type Args = ShellCommand["args"];

/** One command, without what only runs it. */
export interface Simple {
  name: string;
  args: Args;
  /** Its own word, with the folder it was given; null when there is none. */
  program: Word | null;
}

/**
 * What a command would change: the files and folders those words name, the folder it runs in, or something
 * in no folder, such as a pull request. Null for nothing, or nothing its reader knows of.
 */
export type Change = { files: Args } | "its folder" | "anywhere" | null;

export interface Split {
  /** The options, each without the `=value` it came with. */
  flags: string[];
  /** The rest, and all that comes after `--`. */
  plain: Word[];
  /** What an option was given, after `=` or as the next word: the last, when it came twice. */
  values: Map<string, Word>;
}

/** Tells a command's options from the rest. `valued`: the ones that take the next word. */
export function split(args: Args, valued: readonly string[] | RegExp = []): Split {
  const takes = (flag: string) => (valued instanceof RegExp ? valued.test(flag) : valued.includes(flag));
  const flags: string[] = [];
  const plain: Word[] = [];
  const values = new Map<string, Word>();
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word.text === "--") {
      plain.push(...args.slice(i + 1));
      break;
    }
    if (!word.text.startsWith("-") || word.text === "-") {
      plain.push(word);
      continue;
    }
    const given = /^(--?[\w-]+)=(.*)$/s.exec(word.text);
    const flag = given ? given[1]! : word.text;
    flags.push(flag);
    if (given) values.set(flag, { text: given[2]!, unsafe: word.unsafe });
    else if (takes(flag) && args[i + 1]) values.set(flag, args[++i]!);
  }
  return { flags, plain, values };
}

/** Whether an option is given, and not with `=false`. */
export const isOn = ({ flags, values }: Split, ...names: string[]) => names.some((n) => flags.includes(n) && values.get(n)?.text !== "false");

/** Where the first word is that is no option, nor what one in `valued` takes; -1 with none. */
export function firstPlain(args: Args, valued: readonly string[] = []): number {
  for (let i = 0; i < args.length; i++) {
    if (!args[i]!.text.startsWith("-")) return i;
    if (valued.includes(args[i]!.text)) i++;
  }
  return -1;
}

/** Whether a command only says how it is used, or which version it is. `--version` with a word after it is the version of something else, as in `dotnet add package x --version 2`. */
export const onlyHelps = (args: Args) => split(args).flags.includes("--help") || args[0]?.text === "--version" || args.at(-1)?.text === "--version";

/** The files named, or the folder it runs in with none named. */
export const filesOrFolder = (files: Args): Change => (files.length ? { files } : "its folder");
