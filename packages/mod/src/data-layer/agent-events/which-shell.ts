// Which shell a command on Windows is for. Codex names any shell `Bash`, PowerShell too, which is what it
// uses there unless it is set to use another. Only a here-document tells Bash's: PowerShell has none. It
// writes a text of several lines as @'…'@ or @"…"@, and that text, such as a shell script's, may hold one.

// What `<<` is not looked for in: a comment, and a text in quotes, with either shell's escapes.
const TEXT = /(?<![^\s;(){}|&])#[^\n]*|'[^']*'|"(?:[\\`][\s\S]|[^"\\`])*"/y;
const HERE_DOCUMENT = /<<(-?)[ \t]*(["']?)([\w.-]+)\2/y;
const POWERSHELL_TEXT = /@(["'])[ \t]*\r?\n[\s\S]*?\n\1@/;

/** Whether `command` holds a here-document that is Bash's own. */
export function hasHereDocument(command: string): boolean {
  if (POWERSHELL_TEXT.test(command)) return false;
  const at = (pattern: RegExp, i: number) => ((pattern.lastIndex = i), pattern.exec(command));
  // The lines each word is alone on, with and without tabs before it.
  const lines = command.split(/\r?\n/);
  const last = new Map(lines.map((line, i) => [line, i]));
  const lastIndented = new Map(lines.map((line, i) => [line.replace(/^\t+/, ""), i]));
  let line = 0;
  for (let i = 0; i < command.length; i++) {
    const text = at(TEXT, i)?.[0];
    if (text) {
      line += text.split("\n").length - 1;
      i += text.length - 1;
    } else if (command[i] === "\n") line++;
    else if (command[i] === "<" && command[i + 1] === "<") {
      const [, tabs, , word] = command[i + 2] === "<" ? [] : (at(HERE_DOCUMENT, i) ?? []);
      if (word && ((tabs ? lastIndented : last).get(word) ?? 0) > line) return true;
      while (command[i + 1] === "<") i++;
    } else if (command[i] === "\\") i++;
  }
  return false;
}
