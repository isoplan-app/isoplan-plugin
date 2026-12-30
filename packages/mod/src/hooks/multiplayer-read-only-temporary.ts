// What is in the system's temporary folders, for the read-only check (multiplayer-read-only.ts): a try-out may
// be written there. The shell reader places a path only when it is written out, so a temporary folder or file
// that a variable names, or a command makes, is written out first (`withTemporary`): Bash's in
// -temporary-bash.ts, PowerShell's in -temporary-powershell.ts.

import { isAbsolute, isWindowsPath, normalize } from "../data-layer/git.js";
import type { ShellCommand, Word } from "../data-layer/shell-writes.js";
import { bashWithTemporary } from "./multiplayer-read-only-temporary-bash.js";
import { powershellWithTemporary } from "./multiplayer-read-only-temporary-powershell.js";

// The system's temporary folders, as each OS and shell names them.
const TEMPORARY = ["/tmp", "/private/tmp", "/var/tmp", "/var/folders", "/private/var/folders"];
// No path is longer; what is may be a text made to be long.
const LONGEST_PATH = 1024;

export function inTemporary(p: string, own: readonly string[]): boolean {
  const same = (s: string) => (isWindowsPath(s) || /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s).replace(/\/+$/, "");
  const at = same(normalize(p));
  return [...TEMPORARY, ...own.map((t) => normalize(t))].some((t) => at === same(t) || at.startsWith(same(t) + "/"));
}

// Whether a file or folder is in a temporary folder. One with a glob or a variable in it is when the folder
// before that is, and nothing after it goes up again; one that begins with a variable could be anywhere.
export function isTemporary(w: Word, place: (w: Word) => string | null, own: readonly string[]): boolean {
  let known: Word = w;
  if (w.unsafe) {
    const at = w.text.search(/[*?$`<%]/);
    if (/^[$`<%]/.test(w.text) || (at >= 0 && /(^|[\\/])\.\.([\\/]|$)/.test(w.text.slice(at)))) return false;
    known = { text: at < 0 ? w.text : /^(.*[\\/])?/s.exec(w.text.slice(0, at))![0] || ".", unsafe: false };
  }
  const p = place(known);
  return p !== null && inTemporary(p, own);
}

/** The command with each temporary folder or file that a variable names, or a command in it makes, written out. */
export function withTemporary(command: string, shell: ShellCommand["shell"], own: readonly string[]): string {
  const path = (text: string) => temporaryPath(text, own);
  // macOS ends its own with a slash, so a name may follow it straight away.
  const system = own.some((folder) => folder.endsWith("/")) ? "/tmp/" : "/tmp";
  if (shell === "bash") return bashWithTemporary(command, path, system);
  if (shell === "powershell") return powershellWithTemporary(command, path, system);
  // Not one the command gives a value.
  const given = new Set([...command.matchAll(/\bset\s+(?:\/[ap]\s+)?"?(TEMP|TMP)\s*=/gi)].map((m) => m[1]!.toUpperCase()));
  return command.replace(/%(TEMP|TMP)%/gi, (whole, name: string) => (given.has(name.toUpperCase()) ? whole : "/tmp"));
}

/** What a file or folder is written out as when it is in a temporary folder; null when it isn't, as for one that goes up out of a folder. */
export type TemporaryPath = (text: string) => string | null;

// What only running the command shows of a name is a word of its own there.
export function temporaryPath(text: string, own: readonly string[]): string | null {
  if (text.includes("..") || text.length > LONGEST_PATH) return null;
  let known = text;
  // From the inside out, for one in another.
  for (let before = ""; before !== known; ) {
    before = known;
    known = known.replace(/\$?\(\([^()]*\)\)|\$\([^()]*\)|`[^`]*`|\$\$|\$\{[^{}]*\}|\$\w+/g, "made");
  }
  const path = known
    .replace(/[^\w.:\\/~-]/g, "-")
    .replace(/^\/([A-Za-z])(?=\/)/, "$1:")
    .replace(/\\/g, "/");
  return isAbsolute(path) && inTemporary(path, own) ? path : null;
}
