// Codex's terminal UI, run in a pseudo-terminal nobody sees: typing into it, and reading what it shows.

import { getCodex, type Cell } from "./get-codex.js";
import type { Computer } from "./made-up-computer.js";

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const KEYS = { enter: "\r", esc: "\x1b", up: "\x1b[A", down: "\x1b[B", tab: "\t", ctrlC: "\x03" };

export interface Screen {
  readonly pid: number;
  /** Just after it was opened, in ms. */
  readonly startedBy: number;
  /** What is on the screen now, and with `all` what has scrolled off it too. */
  text(all?: boolean): string;
  /** The lines under the prompt: Isoplan's footer or Codex's own, and Codex's hints. */
  footer(): string;
  /** The colour of the first `text` on the screen: `#rrggbb`, a number of the terminal's own palette, or null for its default one; undefined when it isn't there. */
  colorOf(text: string): string | number | null | undefined;
  /** Sends keys as they are (KEYS), and gives Codex a moment to act on them. */
  press(keys: string): Promise<void>;
  /** What is typed at the prompt and not sent. */
  typed(): string;
  /** Types a prompt and sends it. */
  type(prompt: string): Promise<void>;
  /** Waits until `pattern` is on the screen, and fails with what is there instead. */
  until(pattern: RegExp, o?: { ms?: number; all?: boolean }): Promise<void>;
  /** Waits until Codex takes a prompt. */
  ready(): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  /** Leaves Codex as a person does; whether it ended by itself. */
  quit(): Promise<boolean>;
}

/** How long Codex is given to show something, on a computer that is busy with other tests too. */
const WAIT_MS = 20_000;

const colorOf = (cell: Cell): string | number | null => (cell.isFgRGB() ? `#${cell.getFgColor().toString(16).padStart(6, "0")}` : cell.isFgPalette() ? cell.getFgColor() : null);

export function openScreen({ env, repo }: Computer, args: string[], { cols = 130, rows = 42 } = {}): Screen {
  const { codex, pty, Terminal } = getCodex();
  const terminal = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
  const codexProcess = pty.spawn(codex, args, { cols, rows, cwd: repo, env });
  const startedBy = Date.now();
  let isGone = false;
  codexProcess.onExit(() => (isGone = true));
  codexProcess.onData((data) => terminal.write(data));
  // The terminal's own answers, to what Codex asks it as it opens.
  terminal.onData((data) => isGone || codexProcess.write(data));

  const lines = (all: boolean) => {
    const { active } = terminal.buffer;
    // A window made narrower keeps what was beyond its edge. A space that keeps two words together looks like any other.
    return Array.from({ length: active.length - (all ? 0 : active.baseY) }, (_, i) => active.getLine(i + (all ? 0 : active.baseY))?.translateToString(true, 0, terminal.cols).replaceAll("\u00a0", " ") ?? "");
  };
  const text = (all = false) => lines(all).join("\n").trimEnd();
  // Without the empty lines, and Codex's opening picture in dots.
  const brief = () => text(true).split("\n").filter((line) => /[^\s\u2800-\u28ff]/.test(line)).join("\n");
  const isRule = (line: string) => /^─{10,}$/.test(line);
  const typed = () => {
    const shown = text().split("\n");
    // The prompt is between two lines across the whole screen.
    const below = shown.findLastIndex(isRule);
    const above = shown.slice(0, below).findLastIndex(isRule);
    return shown
      .slice(above + 1, below)
      .map((line) => line.replace(/^\s*› ?/, "").trim())
      .join("\n")
      .trim();
  };
  const press = async (keys: string) => {
    if (!isGone) codexProcess.write(keys);
    await sleep(400);
  };
  const until: Screen["until"] = async (pattern, { ms = WAIT_MS, all = false } = {}) => {
    for (const end = Date.now() + ms; Date.now() < end && !isGone; await sleep(100)) if (pattern.test(text(all))) return;
    throw new Error(`${pattern} never came on the screen${isGone ? " (Codex ended)" : ""}, which shows:\n${brief()}`);
  };
  return {
    pid: codexProcess.pid,
    startedBy,
    text,
    footer() {
      const shown = text().split("\n");
      return shown
        .slice(shown.findLastIndex(isRule) + 1)
        .map((line) => line.trim())
        .join("\n")
        .trim();
    },
    colorOf(wanted) {
      const { active } = terminal.buffer;
      for (let y = active.baseY; y < active.length; y++) {
        const x = active.getLine(y)?.translateToString(true).replaceAll("\u00a0", " ").indexOf(wanted) ?? -1;
        const cell = x < 0 ? undefined : active.getLine(y)!.getCell(x);
        if (cell) return colorOf(cell);
      }
      return undefined;
    },
    press,
    typed,
    async type(prompt) {
      const isTyped = () => typed().startsWith(prompt.trim().split("\n")[0]!.slice(0, 40));
      await press(prompt);
      // Enter that comes too soon after is taken for a pasted line break.
      await sleep(200);
      for (const end = Date.now() + WAIT_MS; !isTyped(); await sleep(100)) if (Date.now() > end) throw new Error(`Codex didn't take what was typed:\n${brief()}`);
      // One isn't always enough: with Codex's list of skills open under it, the first only picks from
      // that, and Codex takes none until it has opened its session.
      for (let i = 0; i < 20; i++) {
        await press(KEYS.enter);
        if (!isTyped()) return;
        await sleep(300);
      }
      throw new Error(`Codex never took the prompt:\n${brief()}`);
    },
    until,
    ready: () => until(/^\s*›/m),
    async resize(newCols, newRows) {
      codexProcess.resize(newCols, newRows);
      terminal.resize(newCols, newRows);
      await sleep(500);
    },
    async quit() {
      for (let i = 0; i < 4 && !isGone; i++) await press(KEYS.ctrlC);
      for (let i = 0; i < 30 && !isGone; i++) await sleep(100);
      if (isGone) return true;
      codexProcess.kill();
      return false;
    },
  };
}
