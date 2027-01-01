// What a command of an update check came to, for the log.

/** What a command run said: its exit code and the end of its output, or why it didn't run to the end. */
export interface Ran {
  code: number | null;
  output: string;
  /** It couldn't start, or ran past its time and was stopped. */
  error?: string;
}

/** Why it failed; null when it didn't. */
export const failureOf = (r: Ran): string | null => r.error ?? (r.code === null ? "didn't finish" : r.code !== 0 ? `failed with exit code ${r.code}` : null);

/** The lines it printed that say something, without the terminal's colour codes. */
export const linesOf = (output: string): string[] =>
  output
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
