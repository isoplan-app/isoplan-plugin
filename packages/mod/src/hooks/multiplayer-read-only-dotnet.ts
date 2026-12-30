// What a PowerShell command changes with no command of its own, for the read-only check (multiplayer-read-only.ts):
// .NET's ways to write, copy, move or delete a file or folder (`[IO.File]::WriteAllText('a.ts', $x)`), and those of
// a file or a document it holds (`(Get-Item a.ts).Delete()`). A file it names in a temporary folder is let through; which
// one an object stands for can't be told, so what changes that one is refused wherever it is.

import { commandWords, type Word } from "../data-layer/shell-writes.js";
import { temporaryPath } from "./multiplayer-read-only-temporary.js";
import { readerOf } from "./multiplayer-read-only-temporary-powershell.js";

// The types that write, without the `System.` before them, each with the arguments its methods change.
const TYPE = String.raw`(?:System\.)?IO\.(File|Directory|StreamWriter|FileStream)`;
const CALLED = new RegExp(String.raw`\[${TYPE}\]::(\w+)$`, "i");
const MADE = new RegExp(`^${TYPE}$`, "i");
const FIRST = [0];
const BOTH = [0, 1];
function changed(type: string, method: string): readonly number[] {
  if (/^(streamwriter|filestream)$/i.test(type)) return /^new$/i.test(method) ? FIRST : [];
  if (/^(move|replace)$/i.test(method)) return BOTH;
  if (/^copy$/i.test(method)) return [1];
  return /^(writeall|appendall|appendtext|create|open(write)?$|delete|encrypt|decrypt|set(?!currentdirectory))/i.test(method) ? FIRST : [];
}
// Opened to read: the third argument says so.
const READS = /^\((?:[^,()]|\([^()]*\))*,(?:[^,()]|\([^()]*\))*,\s*['"]?(?:\[[\w.]+\]::)?Read['"]?\s*[,)]/i;

// An object's own ways: those that change what it stands for, and those that write the file they are given.
const ITS_OWN = /\.(Delete|MoveTo|CreateText|AppendText|OpenWrite|CreateSubdirectory)$/i;
const TO_A_FILE = /\.(CopyTo|Save)$/i;

/** The first such call that may change something outside the temporary folders, as the refusal names it; null with none. `text`: with its temporary folders written out. */
export function dotNetChange(text: string, own: readonly string[]): string | null {
  for (const line of commandWords(text, "powershell")) {
    for (const [i, word] of line.words.entries()) {
      const found = callAt(line.text, line.words, i, word);
      if (found && !found.files.every((file) => file !== undefined && temporaryPath(file, own) !== null)) return found.said;
    }
  }
  return null;
}

// What a word calls, and the files that changes, each undefined when it can't be told; null for no such call.
function callAt(text: string, words: readonly Word[], i: number, word: Word): { said: string; files: (string | undefined)[] } | null {
  // One in quotes is a text.
  if (word.start === undefined || word.end! - word.start !== word.text.length) return null;
  const opens = text[word.end!] === "(" ? word.end! : -1;
  const type = MADE.exec(word.text)?.[1];
  if (type) {
    if (!words.slice(0, i).some((w) => /(^|=)new-object$/i.test(w.text))) return null;
    if (opens >= 0) return reads(type, "new", text.slice(opens)) ? null : { said: `New-Object ${word.text}`, files: given(text, opens).slice(0, 1) };
    const at = words[i + 1]?.text.startsWith("-") ? words[i + 2] : words[i + 1];
    return { said: `New-Object ${word.text}`, files: at?.start === undefined ? given(text, at ? -1 : word.end!) : [readerOf(text).sum(at.start, 0)?.text] };
  }
  if (opens < 0) return null;
  const [called, of, method] = CALLED.exec(word.text) ?? [];
  if (of) {
    const which = reads(of, method!, text.slice(opens)) ? [] : changed(of, method!);
    const files = which.length ? given(text, opens) : [];
    return which.length ? { said: called!, files: which.map((n) => files[n]) } : null;
  }
  const its = ITS_OWN.exec(word.text);
  if (its) return { said: `${its[0]}()`, files: [undefined] };
  const to = TO_A_FILE.exec(word.text);
  return to ? { said: `${to[0]}()`, files: given(text, opens).slice(0, 1) } : null;
}

const reads = (type: string, method: string, from: string) => (/^filestream$/i.test(type) || /^open$/i.test(method)) && READS.test(from);

// The first two arguments from the bracket at `opens`, as far as they can be read; one that can't be is undefined, and so is what comes after it.
function given(text: string, opens: number): [string | undefined, string | undefined] {
  const { sum } = readerOf(text);
  const first = text[opens] === "(" ? sum(opens + 1, 0) : null;
  const comma = first && /^\s*,/.exec(text.slice(first.end, first.end + 200));
  return [first?.text, comma ? sum(first.end + comma[0].length, 0)?.text : undefined];
}
