// PowerShell's temporary folders and files for the read-only check, written out where the command uses them
// (multiplayer-read-only-temporary.ts): `$env:TEMP` and its like, what an expression makes of them, such as
// `Join-Path $env:TEMP ("try-" + $n)`, and the command's own variables that only ever hold one of those.

import { commandWords, substitutions, type Word } from "../data-layer/shell-writes.js";
import { nearest } from "./multiplayer-read-only-temporary-bash.js";
import type { TemporaryPath } from "./multiplayer-read-only-temporary.js";

// What a command makes a name of its own for, and a name in any other that only running it shows.
const FILE = "/tmp/made";
const NAME = "made";
// How many brackets deep an expression is read.
const DEEPEST = 10;

/** `system`: the system's own folder as it stands in its variables, with a slash at its end where they have one. */
export function powershellWithTemporary(command: string, path: TemporaryPath, system: string): string {
  // One the command itself gives a value is judged as any other variable.
  const first = given(command, path);
  let text = command
    .replace(/\$env:LOCALAPPDATA[\\/]Temp(?![\w.-])|\$\{env:LOCALAPPDATA\}[\\/]Temp(?![\w.-])/gi, "/tmp")
    .replace(/\$(env:(?:TEMP|TMP|TMPDIR))(?!\w)|\$\{(env:(?:TEMP|TMP|TMPDIR))\}/gi, (whole, bare: string | undefined, braced: string | undefined) => (first.has((bare ?? braced!).toLowerCase()) ? whole : system))
    // In a text, where no expression is read.
    .replace(/\$\(\s*\[(?:System\.)?IO\.Path\]::GetTempPath\(\)\s*\)/gi, "/tmp/");
  // One variable may hold another, so it is gone over again while anything changes.
  for (let pass = 0; pass < 5; pass++) {
    const held = given(text, path);
    // Not where it is given its value.
    const next = bracketsOut(
      text.replace(/\$(?:\{((?:env:)?\w+)\}|((?:env:)?[A-Za-z_]\w*)(?!\w))(?!\s*[-+*/]?=(?!=))/gi, (whole, braced: string | undefined, bare: string | undefined) => nearest(held.get((braced ?? bare!).toLowerCase())) ?? whole),
      path,
    );
    if (next === text || next.length > 2 * 32768) return next;
    text = next;
  }
  return text;
}

// Every value the command gives each of its variables, as a temporary path, or null for anything else.
function given(command: string, path: TemporaryPath): Map<string, (string | null)[]> {
  const all = new Map<string, (string | null)[]>();
  if (!command.includes("$")) return all;
  const give = (name: string, value: string | null) => {
    const key = name.toLowerCase();
    const held = all.get(key) ?? [];
    held.push(value);
    all.set(key, held);
  };
  const readers = new Map<string, Reader>();
  for (const { text, words } of commandWords(command, "powershell")) {
    words.forEach((w: Word, i) => {
      if (!w.unsafe || /["']/.test(text[w.start!]!)) return;
      // `$x = y`, `$x=y`, one with a type before it, and the first in a block.
      const [, name, how] = /^\{?(?:\[[\w.[\]]+\])?\$\{?((?:env:)?\w+)\}?(?:([-+*/]?)=(?!=)|$)/i.exec(w.text) ?? [];
      if (name === undefined) return;
      const next = words[i + 1];
      const sign = how !== undefined ? w : next && /^[-+*/]?=(?!=)/.test(next.text) ? next : null;
      if (!sign) {
        if (i === 0 && next?.text === "in") give(name, null); // `foreach ($x in …)`
        return;
      }
      if (how || /^[-+*/]/.test(sign === w ? "" : sign.text)) return give(name, null);
      const reader = readers.get(text) ?? readerOf(text);
      readers.set(text, reader);
      const value = reader.sum(text.indexOf("=", sign.start) + 1, 0);
      give(name, value && /^[^\S\n]*(?:[;|)}#\r\n]|$)/.test(text.slice(value.end, value.end + 200)) ? path(value.text) : null);
    });
  }
  return all;
}

// The command with each expression in brackets that gives a temporary path replaced by that path.
function bracketsOut(command: string, path: TemporaryPath): string {
  if (!/\/tmp|GetTemp|New-TemporaryFile/i.test(command)) return command;
  const reader = readerOf(command);
  let out = "";
  for (let i = 0; i < command.length; ) {
    const ch = command[i]!;
    const to = ch === "'" || ch === '"' ? reader.quote(i)?.end : undefined;
    const value = ch === "(" || ch === "[" ? reader.term(i, 0) : null;
    const known = value && path(value.text);
    out += known ?? command.slice(i, to ?? i + 1);
    i = known ? value!.end : (to ?? i + 1);
  }
  return out;
}

/** What a part of the command gives, as text, and where what follows it begins. */
export interface Read {
  text: string;
  end: number;
}

/** Each reads the part of the command that begins at `at`; null for anything it doesn't know. */
export interface Reader {
  /** Terms with `+` between them. */
  sum(at: number, deep: number): Read | null;
  term(at: number, deep: number): Read | null;
  /** A quoted text. */
  quote(at: number): Read | null;
}

// Reads PowerShell's expressions as far as they are made of written text, paths and a few commands. A name that
// only running the command shows is `made`.
export function readerOf(src: string): Reader {
  const runs = new Map(substitutions(src, "powershell").map((s) => [s.from, s.to]));
  const past = (pattern: RegExp, at: number): Read | null => {
    pattern.lastIndex = at;
    const found = pattern.exec(src);
    return found && { text: found[0], end: at + found[0].length };
  };
  const variable = (at: number) => runs.get(at) ?? past(/\$(?:\{[\w:]+\}|[\w:]+)/y, at)?.end;

  const sum = (at: number, deep: number): Read | null => {
    let all = term(at, deep);
    while (all) {
      const plus = past(/\s*\+/y, all.end);
      if (!plus) return all;
      const next = term(plus.end, deep);
      all = next && { text: all.text + next.text, end: next.end };
    }
    return null;
  };

  const term = (from: number, deep: number): Read | null => {
    if (deep > DEEPEST) return null;
    const at = past(/\s*/y, from)!.end;
    const ch = src[at];
    if (ch === "'" || ch === '"') return quote(at);
    if (ch === "(") {
      const inside = sum(at + 1, deep + 1);
      const end = inside && past(/\s*\)/y, inside.end)?.end;
      return end ? asked({ text: inside.text, end }) : null;
    }
    if (ch === "[") return type(at, deep);
    if (ch === "$") {
      const end = variable(at);
      return end === undefined ? null : asked({ text: NAME, end });
    }
    const word = past(/[\w./:\\~%-]+/y, at);
    return word && (command(word.text.toLowerCase(), word.end, deep) ?? word);
  };

  const quote = (at: number): Read | null => {
    const double = src[at] === '"';
    let text = "";
    for (let i = at + 1; i < src.length; ) {
      const ch = src[i]!;
      if (ch === src[at] && src[i + 1] !== ch) return { text, end: i + 1 };
      const run = double && ch === "$" ? variable(i) : undefined;
      // A quote is doubled in its own kind, and a backtick takes what comes after it as it is.
      const two = ch === src[at] || (double && ch === "`");
      text += run !== undefined ? NAME : two ? (src[i + 1] ?? "") : ch;
      i = run ?? i + (two ? 2 : 1);
    }
    return null;
  };

  // .NET's own ways to a temporary file, a name, and a path from its parts.
  const type = (at: number, deep: number): Read | null => {
    const found = past(/\[(?:System\.)?(?:IO\.Path\]::(?:GetTempPath|GetTempFileName|GetRandomFileName)|guid\]::NewGuid)\(\)/iy, at);
    if (found) return asked({ text: /GetTempPath/i.test(found.text) ? "/tmp/" : /GetTempFileName/i.test(found.text) ? FILE : NAME, end: found.end });
    const parts: string[] = [];
    for (let end = past(/\[(?:System\.)?IO\.Path\]::Combine\(/iy, at)?.end; end !== undefined; ) {
      const part = sum(end, deep + 1);
      const after = part && past(/\s*[,)]/y, part.end);
      if (!after) return null;
      parts.push(part.text);
      if (after.text.endsWith(")")) return { text: joined(parts), end: after.end };
      end = after.end;
    }
    return null;
  };

  // The commands that make a temporary file, a path or a name.
  const command = (name: string, at: number, deep: number): Read | null => {
    if (!/^(join-path|new-item|ni|mkdir|md|new-temporaryfile|new-guid|get-random|get-date)$/.test(name)) return null;
    const named = new Map<string, string>();
    const plain: string[] = [];
    let end = at;
    for (let next = past(NEXT_WORD, end); next; next = past(NEXT_WORD, end)) {
      const option = past(/-[A-Za-z]+(?!\S)/y, next.end);
      const value = option && !/^-(force|recurse)$/i.test(option.text) ? past(/[^\S\n]+(?=[^\s;|)}&#-])/y, option.end) : null;
      const given = option && !value ? { text: "", end: option.end } : term(value?.end ?? next.end, deep + 1);
      if (!given) return null;
      if (option) named.set(option.text.toLowerCase(), given.text);
      else plain.push(given.text);
      end = given.end;
    }
    if (name === "new-temporaryfile") return { text: FILE, end };
    if (name === "new-guid" || name === "get-random" || name === "get-date") return { text: NAME, end };
    const path = named.get("-path") ?? plain.shift();
    if (path === undefined) return null;
    const rest = name === "join-path" ? [named.get("-childpath") ?? plain.shift() ?? "", ...plain] : [named.get("-name") ?? ""];
    return { text: joined([path, ...rest]), end };
  };

  // What is asked of a value: of a path only what gives the path itself, since another may go up from it.
  const asked = (value: Read): Read | null => {
    const members = past(/(?:\.\w+(?:\([^()\n]*\))?)+/y, value.end);
    if (!members) return value;
    return value.text === NAME || /^(?:\.(?:FullName|Path|ToString\(\)|Trim\(\)))+$/i.test(members.text) ? { text: value.text, end: members.end } : null;
  };

  return { sum, term, quote };
}
// Up to a command's next word, on the same line.
const NEXT_WORD = /[^\S\n]+(?=[^\s;|)}&#])/y;

const joined = (parts: readonly string[]): string =>
  parts
    .filter((p) => p !== "")
    .map((p, i) => (i ? p.replace(/^[\\/]+/, "") : p).replace(/[\\/]+$/, ""))
    .join("/");
