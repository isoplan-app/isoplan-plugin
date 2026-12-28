// Bash's and zsh's temporary folders and files for the read-only check, written out where the command uses them
// (multiplayer-read-only-temporary.ts): the system's variables, `$(mktemp)`, and the command's own variables
// that only ever hold one of those.

import { commandWords, shellFiles, substitutions, type ShellCommand, type Word } from "../data-layer/shell-writes.js";
import type { TemporaryPath } from "./multiplayer-read-only-temporary.js";
import { split } from "./multiplayer-read-only-words.js";

// The system's variables for its temporary folder: these names in capitals.
const SYSTEM = new Set(["TMPDIR", "TEMP", "TMP"]);
// What a command makes a name of its own for.
const MADE = "/tmp/made";
// No use of mktemp is longer; what is may be a text made to be long.
const LONGEST = 1000;
// `$x`, `${x}`, `${x:-y}` and the like, which give y when x holds nothing, and `${x%/}`, without the slash at its end.
const USED = /\$([A-Za-z_]\w*)|\$\{([A-Za-z_]\w*)(?::?[-=]([^{}]*)|%%?\/)?\}/g;

/** `system`: the system's own folder as it stands in its variables, with a slash at its end where they have one. */
export function bashWithTemporary(command: string, path: TemporaryPath, system: string): string {
  if (!command.includes("$") && !command.includes("`")) return command;
  const first = given(command, path, system);
  // Not one the command itself gives a value: that is judged as any other variable.
  let text = systemOut(command, (name) => !first.has(name), path, system);
  text = mktempOut(text, path);
  // One variable may hold another, so it is gone over again while anything changes.
  for (let pass = 0; pass < 5; pass++) {
    const held = given(text, path, system);
    const next = text.replace(USED, (whole, bare: string | undefined, braced: string | undefined) => nearest(held.get(bare ?? braced!)) ?? whole);
    if (next === text || next.length > 2 * 32768) return next;
    text = next;
  }
  return text;
}

// Of the paths one variable holds, the one nearest the temporary folder, which going up from leaves it soonest;
// null when it may hold something else, too.
export const nearest = (held: readonly (string | null)[] | undefined): string | null => (!held?.length || held.includes(null) ? null : (held as string[]).reduce((a, b) => (b.split("/").length < a.split("/").length ? b : a)));

// The system's temporary folder in place of its variables. One with another folder to use when it is empty is
// the system's too, when that other is temporary.
function systemOut(command: string, theirs: (name: string) => boolean, path: TemporaryPath, system: string): string {
  // From the inside out, for one in another's `:-`.
  for (let pass = 0; pass < 3; pass++) {
    const next = command.replace(USED, (whole, bare: string | undefined, braced: string | undefined, or: string | undefined) => {
      const name = bare ?? braced!;
      const other = (or ?? "").replace(/^(["'])(.*)\1$/s, "$2");
      return SYSTEM.has(name) && theirs(name) && (!other || path(systemOut(other, theirs, path, system)) !== null) ? (whole.endsWith("/}") && !other ? "/tmp" : system) : whole;
    });
    if (next === command) break;
    command = next;
  }
  return command;
}

// Every value the command gives each of its variables, as a temporary path, or null for anything else.
function given(command: string, path: TemporaryPath, system: string): Map<string, (string | null)[]> {
  const all = new Map<string, (string | null)[]>();
  const give = (name: string, value: string | null) => {
    // The first value of one of the system's may be made from what it held.
    const from = value !== null && SYSTEM.has(name) && !all.has(name) ? systemOut(value, (n) => n === name, path, system) : value;
    const held = all.get(name) ?? [];
    held.push(from === null ? null : path(from));
    all.set(name, held);
  };
  const assigns = (w: Word): boolean => {
    const m = /^([A-Za-z_]\w*)(\[[^\]]*\]|\+|\[[^\]]*\]\+)?=(.*)$/s.exec(w.text);
    if (m) give(m[1]!, m[2] ? null : m[3]!);
    return m !== null;
  };
  for (const { words } of commandWords(command, "bash")) {
    let i = 0;
    while (words[i] && /^(while|until|if|elif|then|do|else|!|\{|time)$/.test(words[i]!.text)) i++;
    while (words[i] && assigns(words[i]!)) i++;
    const [name, ...args] = words.slice(i);
    if (!name) continue;
    if (/^(export|local|declare|typeset|readonly)$/.test(name.text)) args.forEach(assigns);
    else if (name.text === "for" || name.text === "select") args.slice(0, 1).forEach((w) => give(w.text, null));
    else if (/^(read|mapfile|readarray|getopts)$/.test(name.text)) args.forEach((w) => give(w.text, null));
    else if (name.text === "printf" && args[0]?.text === "-v" && args[1]) give(args[1].text, null);
  }
  return all;
}

// `$(mktemp)`, or in backticks, with whatever stands in it to try it another way.
function mktempOut(command: string, path: TemporaryPath): string {
  if (!command.includes("mktemp")) return command;
  let out = "";
  let from = 0;
  for (const s of substitutions(command, "bash").sort((a, b) => a.from - b.from)) {
    if (s.from < from || s.text.length > LONGEST || !/^\s*mktemp\b/.test(s.text)) continue;
    const commands: ShellCommand[] = [];
    shellFiles(s.text, null, { everyRedirect: true, onCommand: (c) => void commands.push(c) });
    if (!commands.length || !commands.every((c) => c.name === "mktemp" && c.outputs.every((w) => w.text === "/dev/null") && makesTemporary(c, path))) continue;
    out += command.slice(from, s.from) + MADE;
    from = s.to;
  }
  return out + command.slice(from);
}

// Whether mktemp makes its file or folder in a temporary one: it does unless a template or a folder says another.
function makesTemporary({ args }: ShellCommand, path: TemporaryPath): boolean {
  const { flags, plain, values } = split(args, ["-p", "-t", "--suffix"]);
  if (args.some((a) => a.text.includes(".."))) return false;
  const folder = values.get("-p") ?? values.get("--tmpdir");
  if (folder && path(folder.text) === null) return false;
  const inIt = folder !== undefined || flags.some((f) => f === "--tmpdir" || /^-[a-z]*t$/.test(f));
  return plain.every((w) => (/^[\\/~$]|^[A-Za-z]:/.test(w.text) ? path(w.text) !== null : inIt));
}
