// The shell reader: the files a shell command writes, so a write through Bash, PowerShell or cmd
// counts as an edit just as an Edit does, and the files it reads, so a read through the shell counts
// as checking a file just as a Read does. It is a heuristic: it reads redirects and a handful of
// commands (below), and skips anything it can't read rather than guess — a path with a variable or
// a glob in it, a `cd` to somewhere it can't place, a script the command runs. Files that programs
// a command starts write or read stay invisible.
//
// It reads Bash and zsh, PowerShell (on Windows or not), and cmd, which a command reaches through
// `cmd /c "…"`; `powershell -Command "…"`, `pwsh -c` and `bash -c` / `sh -c` / `zsh -c` are read
// in their own shell too, whatever options stand before, and so is a here-document or a here-string
// one of those shells takes its commands from. What `$( )`, `<( )` or backticks run is read as well,
// in double quotes too. Absolute paths, paths relative to the folder, and `~` (with `home`) are
// placed; Git Bash's /c/… is C:/… on a Windows cwd.
//
// Within one chained command (&&, ||, ;, |, newlines) it follows the folder: cd (cmd's cd /d too),
// pushd and popd, and PowerShell's Set-Location, sl, chdir, Push-Location and Pop-Location. In Bash
// a cd in brackets holds only there, as one in a part of a pipe does, in cmd as well. Across
// commands it doesn't need to: the folder a command starts in is the transcript line's cwd (see
// claude-code.ts). It also names the folders the command's programs run in, after any cd, and the
// ones a program is pointed at — git -C, --git-dir, --work-tree; npm --prefix; pnpm -C, --dir;
// yarn --cwd; make -C, --directory — so a command run in another repo can be placed there (#74).
//
// What counts as a write:
//   >  >>              to a file (not 2>, >&, &>, /dev/null, $null or nul); heredocs are skipped over
//   tee [-a] f…        sed -i / perl -i / awk -i inplace / yq -i … f…
//   sort -o f, sponge f
//   cp / mv / install  the last path is the target (a folder target takes each source's name)
//   rm f…, touch f…
//   Set-Content, Add-Content, Out-File    -Path / -FilePath / -LiteralPath, or the first positional
//   New-Item -ItemType File               -Path (with -Name), or the first positional
//   Copy-Item, Move-Item (cp, cpi, copy, mv, mi, move)   -Destination, or the last positional
//   Remove-Item (rm, ri, del, erase, rmdir)               -Path / -LiteralPath, or every positional
//   cmd: copy, xcopy, move (the last path), del, erase
//
// What counts as a read: only a command's file arguments (not input redirects):
//   cat, head, tail, less, more   sed without -i (the files after the script)
//   Get-Content (gc, cat, type in PowerShell)   -Path / -LiteralPath, or the first positional
//   cmd: type

import { isAbsolute, isWindowsPath, join, normalize } from "./git.js";

/**
 * A word of the command, quotes stripped; unsafe when a variable, substitution or glob is in it.
 * `start` and `end` are where it was typed, for a nested shell's command line.
 */
export interface Word {
  text: string;
  unsafe: boolean;
  start?: number;
  end?: number;
  /** The command lines that substitutions in it run: `$(…)`, `<(…)` or backticks. */
  inner?: string[];
  /** The braces in it that open or close a PowerShell block: where each is in `text`, and where it was typed. */
  braces?: { at: number; typed: number }[];
}

/** What stands between two commands: a pipe, a bracket, or anything else that ends one. */
type Between = ";" | "|" | "(" | ")";
/** `body`: a heredoc's, once it was read past. */
type Op = { op: Between | "write" | "read" | "skip" | "here-string" } | { op: "heredoc"; body?: string };
type Token = Word | Op;

interface Segment {
  words: Word[];
  writes: Word[];
  /** The command lines its substitutions run, those in a redirect's word too. */
  inner: string[];
  /** The heredoc or here-string it is given. */
  given?: string;
  /** It reads a file as its input. */
  isRead?: true;
}

export type Shell = "bash" | "powershell" | "cmd";

export interface ShellOptions {
  /** Read the command as PowerShell (backtick escapes, backslashes literal). */
  powershell?: boolean;
  /** Read it as cmd (caret escapes, double quotes only, %VAR% variables). */
  cmd?: boolean;
  /** The home folder `~` stands for; without it, a path starting with `~` is skipped. */
  home?: string | null;
  /** Whether a path is a folder now: a copy into one lands under the source's name. */
  isDir?: (path: string) => boolean;
  /** How many shells deep this command is; past MAX_DEPTH a nested shell's command is not read. */
  depth?: number;
  /** How many substitutions deep it is; past MAX_WITHIN one is not read. */
  within?: number;
  /** The folder of the Python virtual environment it starts in. */
  environment?: string | null;
  /** Whether this computer runs Windows; told from `cwd` when it isn't given. */
  windows?: boolean;
  /**
   * Told each simple command as it is read, for what is no write of a file, such as git's. A nested shell is
   * told as a command itself, and not read: its `runs` says what it would run.
   */
  onCommand?: (command: ShellCommand) => void;
  /** Told when a substitution in it lies too deep to be read. */
  onUnread?: () => void;
  /**
   * Counts every redirect to a file as a write, `&>` and `2>` too, and the `>` in Bash's `[[ … ]]` and
   * `(( … ))` as none: for whoever has to know all that is written, not only what is worth saying.
   */
  everyRedirect?: boolean;
}

/** What a shell would run: a command line and how to read it, or text that only running it shows; null for a script, or nothing. */
export type ShellLine = Line | "unread" | null;
interface Line {
  text: string;
  as: ShellOptions;
  /** The shell around it has put its variables in by then. */
  unsafe?: boolean;
}

/** One simple command: its name, lower-cased and without its folder or extension, and its arguments. */
export interface ShellCommand {
  shell: Shell;
  /** Empty when there is none, or only running it shows which. */
  name: string;
  args: readonly Word[];
  /** The command's own word, with the folder it was given; null with an empty name. */
  program: Word | null;
  /** The files its output goes to. */
  outputs: readonly Word[];
  /** Its input is given with it: by a pipe, a file, a heredoc or a here-string. */
  isFed: boolean;
  /** The folder of the Python virtual environment activated before it; null with none known. */
  environment: string | null;
  /** Whether this computer runs Windows, as far as is known. */
  windows: boolean;
  /** The folder a command of this shell runs in, under `name` with `args`; null when that can't be told. */
  runsIn(name: string, args: readonly Word[]): string | null;
  /** The absolute path an argument names, from `dir` when it isn't the folder this runs in; null when it can't be told. */
  place(arg: Word, dir?: string | null): string | null;
  /** The files a command of this shell writes, under `name` with `args`: for the command behind one that only runs another, such as xargs. */
  writes(name: string, args: readonly Word[]): Word[];
  /** What a shell under `name` with `args` would run here, read even with a variable in it; null for no shell too. */
  runs(name: string, args: readonly Word[]): ShellLine;
}

/** The deepest a shell inside a shell is read, and a substitution inside a substitution, and the longest command read at all. */
const MAX_DEPTH = 3;
const MAX_WITHIN = 8;
const MAX_LENGTH = 32768;

export interface ShellFiles {
  writes: string[];
  reads: string[];
  dirs: string[];
}

/**
 * { writes, reads, dirs }: the absolute paths `command` writes and reads, and the folders its
 * programs run in, in order, each once. Relative paths resolve against `cwd`, or against where a
 * `cd` in the command moved to; with no cwd they are skipped.
 */
export function shellFiles(
  command: string,
  cwd: string | null,
  { powershell = false, cmd = false, home = null, isDir = () => false, depth = 0, within = 0, environment = null, windows, everyRedirect = false, onCommand, onUnread }: ShellOptions = {},
): ShellFiles {
  const shell: Shell = cmd ? "cmd" : powershell ? "powershell" : "bash";
  const win = windows ?? (Boolean(cwd) && isWindowsPath(cwd!));
  let dir = cwd ? normalize(cwd) : null;
  let pushed: (string | null)[] = []; // the folders pushd left, for popd
  const found = { writes: new Set<string>(), reads: new Set<string>(), dirs: new Set<string>() };
  if (command.length > MAX_LENGTH) return { writes: [], reads: [], dirs: [] };
  const at = (w: Word | undefined) => place(w, dir, win, home);
  const keep = (set: Set<string>, p: string | null) => {
    if (p) set.add(p);
  };
  const ctx: Ctx = { isDir: (w) => !!at(w) && isDir(at(w)!) };
  const readAs = (text: string, as: ShellOptions) => {
    const got = shellFiles(text, dir, { home, isDir, depth, within, environment, windows: win, everyRedirect, onCommand, onUnread, ...as });
    for (const k of ["writes", "reads", "dirs"] as const) for (const p of got[k]) found[k].add(p);
  };

  const read = (s: Segment, piped: boolean) => {
    for (const text of s.inner) {
      if (within < MAX_WITHIN) readAs(text, { powershell, cmd, within: within + 1 });
      else onUnread?.();
    }
    for (const w of s.writes) keep(found.writes, at(w));
    let words = s.words;
    const settings: Word[] = [];
    if (shell === "bash") for (; words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!.text); words = words.slice(1)) settings.push(words[0]!);
    const told = (program: Word | null, args: Word[], outputs: Word[] = []) => {
      const [from, input] = [dir, s.given];
      onCommand?.({
        shell,
        name: program ? commandName(program) : "",
        args,
        program,
        outputs,
        isFed: piped || input !== undefined || !!s.isRead,
        environment,
        windows: win,
        runsIn: (as, given) => runsIn(as, [...given], from, (w, d) => place(w, d, win, home)),
        place: (w, d = from) => place(w, d, win, home),
        writes: (as, given) => pick(shell, as, CMD_WRITERS, PS_WRITERS, WRITERS)?.([...given], ctx) ?? [],
        runs: (as, given) => {
          const line = shellLine(as, [...given], command, true);
          return line === "input" ? (input !== undefined ? { text: input, as: shellOf(as), unsafe: true } : piped ? "unread" : null) : line;
        },
      });
    };
    if (shell === "powershell" && words[0]?.unsafe) {
      // Blocks with a variable in the first word: whoever is told takes them apart.
      if (words[0].braces) return told(words[0], words.slice(1), s.writes);
      // No file that `$x = <command>` writes is read from it.
      const run = assigned(words);
      if (run) told(run[0]!, run.slice(1));
    }
    if (!words.length || words[0]!.unsafe) {
      // In a folder that a variable names, the program is still the one it says.
      const named = words.length && /^[^=]*[\\/][\w.@+-]+$/.test(words[0]!.text) ? { text: words[0]!.text, unsafe: true } : null;
      if (named || s.writes.length) told(named, words.slice(1), s.writes);
      return;
    }
    const name = commandName(words[0]!);
    if (name === "git") words = [words[0]!, ...settings.flatMap(gitSetting), ...words.slice(1)];
    // cmd's switches (/q, /d, /y…) are not paths.
    const switches = shell === "cmd" ? words.slice(1).filter((w) => /^\/[a-z?](:\S*)?$/i.test(w.text)) : [];
    const args = shell === "cmd" ? words.slice(1).filter((w) => !switches.includes(w)) : words.slice(1);
    if (!onCommand) {
      const line = shellLine(name, words.slice(1), command);
      const inner = line === "input" ? (s.given === undefined ? null : { text: s.given, as: shellOf(name) }) : line;
      if (inner && inner !== "unread") {
        if (depth < MAX_DEPTH) readAs(inner.text, { powershell: false, cmd: false, ...inner.as, depth: depth + 1 });
        return;
      }
    }
    if (CD.has(name)) {
      const { named, positional } = shell === "powershell" ? psArgs(args) : { named: {} as PsArgs["named"], positional: shell === "bash" ? posix(args).positional : args };
      const to = named.path || named.literalpath || (shell === "cmd" && positional.length > 1 ? { text: positional.map((w) => w.text).join(" "), unsafe: positional.some((w) => w.unsafe) } : positional[0]);
      if (name === "pushd" || name === "push-location") pushed.push(dir);
      const next = to && to !== true && to.text !== "-" ? at(to) : null;
      // cmd's cd to another drive without /d changes that drive's folder, not where cmd is.
      const otherDrive = shell === "cmd" && name !== "pushd" && next && dir && /^[A-Z]:/.test(next) && next.slice(0, 2) !== dir.slice(0, 2) && !switches.some((w) => /^\/d$/i.test(w.text));
      if (s.writes.length) told(words[0]!, words.slice(1), s.writes);
      if (!otherDrive) dir = next;
      return;
    }
    if (name === "popd" || name === "pop-location") {
      dir = pushed.length ? pushed.pop()! : null;
      return;
    }
    told(words[0]!, words.slice(1), s.writes);
    environment = activated(name, words, at) ?? (name === "deactivate" ? null : environment);
    keep(found.dirs, runsIn(name, args, dir, (w, from) => place(w, from, win, home)));
    const writer = pick(shell, name, CMD_WRITERS, PS_WRITERS, WRITERS);
    if (writer) for (const w of writer(args, ctx)) keep(found.writes, at(w));
    const reader = pick(shell, name, CMD_READERS, PS_READERS, READERS);
    if (reader) for (const r of reader(args, ctx)) if (r.text !== "-") keep(found.reads, at(r));
  };

  // A subshell gives back, as it ends, the folder and the environment it began in: Bash's brackets, and one part
  // of a pipe in Bash and cmd, a loop or a block of commands as one part too.
  type Began = { dir: string | null; pushed: (string | null)[]; environment: string | null };
  const now = (): Began => ({ dir, pushed: [...pushed], environment });
  const back = (to: Began | undefined) => {
    if (to) ({ dir, pushed, environment } = to);
  };
  const brackets: Began[] = [];
  const blocks: { began: Began; piped: boolean }[] = [];
  const parts = segments(tokens(command, shell, everyRedirect));
  parts.forEach((part, k) => {
    if (typeof part === "string") {
      if (shell === "bash" && part === "(") brackets.push(now());
      if (shell === "bash" && part === ")") back(brackets.pop());
      return;
    }
    const [piped, pipes] = [parts[k - 1] === "|", parts[k + 1] === "|"];
    const alone = shell !== "powershell" && (piped || pipes);
    const began = alone ? now() : undefined;
    if (shell === "bash") {
      for (const w of part.words) {
        if (BLOCK_BEGINS.has(w.text)) blocks.push({ began: now(), piped });
        else if (!BLOCK_GOES_ON.has(w.text)) break;
      }
    }
    read(part, piped);
    back(began);
    if (shell === "bash" && BLOCK_ENDS.has(part.words[0]?.text ?? "")) {
      const block = blocks.pop();
      if (block && (block.piped || pipes)) back(block.began);
    }
  });
  return { writes: [...found.writes], reads: [...found.reads], dirs: [...found.dirs] };
}

const BLOCK_BEGINS = new Set(["while", "until", "for", "select", "if", "case", "{"]);
const BLOCK_GOES_ON = new Set(["then", "do", "else", "elif", "!", "time"]);
const BLOCK_ENDS = new Set(["done", "fi", "esac", "}"]);

/** Each simple command's words, those in its substitutions too, with the text they stand in. For the assignments among them. */
export function commandWords(command: string, shell: Shell, within = 0): { text: string; words: Word[] }[] {
  return segments(tokens(command, shell, true)).flatMap((s) =>
    typeof s === "string" ? [] : [{ text: command, words: s.words }, ...(within < MAX_WITHIN ? s.inner.flatMap((text) => commandWords(text, shell, within + 1)) : [])],
  );
}

// `GIT_DIR=x git …` says what `git --git-dir=x …` does.
const gitSetting = (w: Word): Word[] => {
  const given = /^GIT_(DIR|WORK_TREE)=(.*)$/s.exec(w.text);
  return given ? [{ text: `--${given[1] === "DIR" ? "git-dir" : "work-tree"}=${given[2]}`, unsafe: w.unsafe }] : [];
};

// Whether a word was typed as it reads, with no quote or escape in it.
const isBare = (w: Word) => w.start === undefined || w.end! - w.start === w.text.length;

/** The command that PowerShell's `$x = git push` runs, with spaces around the `=` or without; null when the words give a variable no command, but a text or a sum, or nothing. */
export function assigned(words: readonly Word[]): Word[] | null {
  const [, name, value] = /^([^=]*\$[^=]*)(?:=(.*))?$/s.exec(words[0]?.text ?? "") ?? [];
  if (name === undefined) return null;
  const at = value === undefined ? 1 : 0; // the word with the `=`
  const sign = words[at];
  if (!sign || (at && !sign.text.startsWith("="))) return null;
  const text = at ? sign.text.slice(1) : value!;
  const run = text ? { text, unsafe: /[$*?]/.test(text) } : words[at + 1];
  return run && !run.unsafe && isBare(text ? sign : run) ? [run, ...words.slice(at + (text ? 1 : 2))] : null;
}

// The folder of the virtual environment a command turns on: `source v/bin/activate`, or the script itself.
function activated(name: string, words: Word[], at: (w: Word) => string | null): string | null {
  const script = (name === "source" || name === "." || name === "call") && words[1] ? words[1] : words[0]!;
  return /^(.+)\/(?:bin|scripts)\/activate(?:\.\w+)?$/i.exec(at(script) ?? "")?.[1] ?? null;
}

/** A command's name: lower-cased, without its folder or extension. */
export const commandName = (w: Word) => base(w.text).toLowerCase().replace(/\.(exe|cmd|bat)$/, "");

// A shell's own table first (cmd's, or PowerShell's), then the common one.
function pick(shell: Shell, name: string, cmd: Record<string, Files>, ps: Record<string, Files>, common: Record<string, Files>): Files | undefined {
  const own = shell === "cmd" ? cmd : shell === "powershell" ? ps : null;
  if (own && Object.hasOwn(own, name)) return own[name];
  if (shell === "cmd") return undefined;
  return Object.hasOwn(common, name) ? common[name] : undefined;
}

/** How each shell's own command line is read. */
const SHELLS: Record<string, ShellOptions> = { cmd: { cmd: true }, powershell: { powershell: true }, pwsh: { powershell: true }, bash: {}, sh: {}, zsh: {} };
const shellOf = (name: string): ShellOptions => SHELLS[name] ?? {};
/** The options for reading `name`'s command line; null when it is no shell. */
export const readAsShell = (name: string): ShellOptions | null => (Object.hasOwn(SHELLS, name) ? SHELLS[name]! : null);

// PowerShell's own options, by the names and the beginnings of names it takes: those with a value, and those
// that say what it runs.
const PS_VALUED = /^(ex\w*|ep|v(e\w*)?|w(i\w*)?|wo\w*|wd|i|if|inp\w*|o|of|outp\w*|config\w*|cu\w*|set\w*|ps\w*|ea|encodeda\w*)$/;
const begins = (name: string, whole: string) => whole.startsWith(name);

// What a command that is a shell runs: a command line of its own and how to read it, "input" for what it is
// given to read, "unread" for text in another code; null for a script, and for no shell. One argument is passed
// on as the inner shell gets it, quotes and all inside it; several are the rest of the command as typed (cmd's
// /c takes the rest of its line, and drops one pair of outer quotes). Only options before the first argument
// count: `bash script.sh -c` runs a script. A line with a variable in it is read only when `unsafe` asks for that.
function shellLine(name: string, args: Word[], src: string, unsafe = false): ShellLine | "input" {
  if (!Object.hasOwn(SHELLS, name)) return null;
  const as = shellOf(name);
  const rest = (from: number): Line | null => {
    const words = args.slice(from);
    if (!words.length) return null;
    if (words.length === 1) return words[0]!.unsafe && !unsafe ? null : { text: words[0]!.text, as, unsafe: words[0]!.unsafe };
    const [first, last] = [words[0]!, words[words.length - 1]!];
    if (first.start === undefined || last.end === undefined) return null;
    return { text: src.slice(first.start, last.end), as };
  };
  let i = 0;
  let line = false;
  if (name === "cmd") {
    for (; args[i]?.text.startsWith("/"); i++) {
      const t = args[i]!.text;
      if (t === "/?") return null;
      if (!/^\/\/?[ck]$/i.test(t)) continue;
      const given = rest(i + 1);
      if (given && args.length - i - 1 > 1 && /^".*"$/s.test(given.text)) given.text = given.text.slice(1, -1);
      // Git Bash takes `//c` for a /c that it is to leave alone, and so on.
      return given && t.startsWith("//") ? { text: given.text.replace(/(?<!\S)\/(?=\/[a-z?](?!\S))/gi, ""), as } : given;
    }
    return "input";
  }
  if (name === "powershell" || name === "pwsh") {
    for (; i < args.length; i++) {
      const option = /^(?:--?|\/)([a-z]+|\?)$/i.exec(args[i]!.text)?.[1]?.toLowerCase();
      if (option === undefined) break;
      if (option === "?" || option === "h" || option === "help" || (name === "pwsh" && begins(option, "version"))) return null;
      if (begins(option, "command") || option === "cwa") {
        line = true;
        i++;
        break;
      }
      if (begins(option, "file")) return args[i + 1]?.text === "-" ? "input" : null;
      if (begins(option, "encodedcommand") || option === "ec") return "unread";
      if (PS_VALUED.test(option)) i++;
    }
    if (!args[i] || args[i]!.text === "-") return "input";
    // Without -Command, pwsh takes a script.
    return line || name === "powershell" ? rest(i) : null;
  }
  let input = false;
  for (; i < args.length && /^[-+]/.test(args[i]!.text); i++) {
    const t = args[i]!.text;
    if (t === "-" || t === "--") {
      i++;
      break;
    }
    if (t === "--version" || t === "--help") return null;
    if (t.startsWith("--")) {
      if (t === "--rcfile" || t === "--init-file") i++;
      continue;
    }
    // It only checks what it reads.
    if (/^-\w*n/.test(t)) return null;
    if (/^-\w*c/.test(t)) line = true;
    if (/^-\w*s/.test(t)) input = true;
    // `-o pipefail`, and `-euo pipefail`.
    i += t.match(/[oO]/g)?.length ?? 0;
  }
  const w = args[i];
  if (line) return w && (!w.unsafe || unsafe) ? { text: w.text, as, unsafe: w.unsafe } : null;
  if (!w || input || w.text === "/dev/stdin") return "input";
  return w.text.startsWith("<(") ? "unread" : null;
}

// The folder a program runs in: where the shell is, or where its own flag points it.
function runsIn(name: string, args: Word[], dir: string | null, at: (w: Word, from: string | null) => string | null): string | null {
  const flag = (names: string[]): Word | null => {
    let hit: Word | null = null;
    for (let i = 0; i < args.length; i++) {
      const t = args[i]!.text;
      if (t === "--") break;
      const eq = /^(--?[A-Za-z-]+)=(.*)$/.exec(t);
      if (eq && names.includes(eq[1]!)) hit = { text: eq[2]!, unsafe: args[i]!.unsafe };
      else if (names.includes(t) && args[i + 1]) hit = args[++i]!;
    }
    return hit;
  };
  if (name === "git") return gitDir(args, dir, at);
  const to =
    name === "npm" ? flag(["--prefix", "-C"]) : name === "pnpm" ? flag(["-C", "--dir"]) : name === "yarn" ? flag(["--cwd"]) : name === "make" || name === "gmake" ? flag(["-C", "--directory"]) : null;
  return to ? at(to, dir) : dir;
}

// The folder git works in: each `-C <dir>` before the subcommand moves it, relative to the last;
// --work-tree names it, and --git-dir's repo is the folder its .git is in.
function gitDir(args: Word[], dir: string | null, at: (w: Word, from: string | null) => string | null): string | null {
  let here = dir;
  let tree: string | null = null;
  let gitDirAt: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!.text;
    const eq = /^(--git-dir|--work-tree)=(.*)$/.exec(t);
    const value = (w: Word | undefined) => (w ? at(w, here) : null);
    if (t === "--") break;
    // A folder it can't place leaves where git works unknown.
    if (t === "-C" && args[i + 1]) {
      here = at(args[++i]!, here);
      if (!here) return null;
    }
    else if (eq) (eq[1] === "--git-dir" ? (gitDirAt = value({ text: eq[2]!, unsafe: args[i]!.unsafe })) : (tree = value({ text: eq[2]!, unsafe: args[i]!.unsafe })));
    else if (t === "--git-dir") gitDirAt = value(args[++i]);
    else if (t === "--work-tree") tree = value(args[++i]);
    else if (t === "-c" || t === "--namespace") i++;
    else if (!t.startsWith("-")) break;
  }
  if (tree) return tree;
  if (gitDirAt) return /\/\.git$/i.test(gitDirAt) ? gitDirAt.slice(0, -5) || "/" : gitDirAt;
  return here;
}

// The commands that move the folder relative paths resolve against: Bash's, PowerShell's and cmd's names.
const CD = new Set(["cd", "pushd", "chdir", "set-location", "sl", "push-location"]);

/** What a command's files need to know of the machine: whether a word names a folder now. */
interface Ctx {
  isDir(w: Word): boolean;
}
type Files = (args: Word[], ctx: Ctx) => Word[];

const WRITERS: Record<string, Files> = {
  tee: (args) => posix(args).positional,
  touch: (args) => posix(args, ["-d", "-t", "-r"]).positional,
  sed: (args) => sedFiles(args, SED).written,
  gsed: (args) => sedFiles(args, SED).written,
  perl: (args) => sedFiles(args, PERL).written,
  awk: awkFiles,
  gawk: awkFiles,
  yq: yqFiles,
  sort: sortedTo,
  sponge: (args) => posix(args).positional,
  cp: (args, ctx) => copyTarget(args, ["-S"], ctx),
  mv: (args, ctx) => copyTarget(args, ["-S"], ctx),
  install: (args, ctx) => copyTarget(args, ["-m", "-o", "-g", "-S"], ctx),
  "set-content": (args) => one(psArgs(args), ["path", "literalpath"]),
  "add-content": (args) => one(psArgs(args), ["path", "literalpath"]),
  "out-file": (args) => one(psArgs(args), ["filepath", "literalpath", "path"]),
  "new-item": newItem,
  // Deleting a folder (rm -r) is not an edit of a file.
  rm: (args, ctx) => {
    const { flags, positional } = posix(args);
    return flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || f === "--recursive") ? [] : positional.filter((w) => !ctx.isDir(w));
  },
};

// PowerShell's own: its aliases of Copy-Item, Move-Item and Remove-Item shadow Bash's commands.
// The destination, or the last positional; into a folder (one that is there, a trailing slash or
// several sources), each source lands under its own name.
const copyItem: Files = (args, ctx) => {
  const { named, positional } = psArgs(args);
  const dest = named.destination && named.destination !== true ? named.destination : positional.length >= 2 ? positional[positional.length - 1]! : null;
  const from = [named.path, named.literalpath].find((v): v is Word => !!v && v !== true);
  const sources = from ? [from] : dest === named.destination ? positional : positional.slice(0, -1);
  return dest ? into(dest, sources, ctx) : [];
};
// Removing a folder (-Recurse, or one that is there) is not an edit of a file.
const removeItem: Files = (args, ctx) => {
  const { named, positional } = psArgs(args);
  if (named.recurse) return [];
  const hit = [named.path, named.literalpath].find((v): v is Word => !!v && v !== true);
  return (hit ? [hit] : positional).filter((w) => !ctx.isDir(w));
};
const PS_WRITERS: Record<string, Files> = {
  "copy-item": copyItem,
  cpi: copyItem,
  copy: copyItem,
  cp: copyItem,
  "move-item": copyItem,
  mi: copyItem,
  move: copyItem,
  mv: copyItem,
  "remove-item": removeItem,
  ri: removeItem,
  rm: removeItem,
  del: removeItem,
  erase: removeItem,
  // Sort-Object, which writes no file.
  sort: () => [],
};

// cmd's: copy, xcopy and move write the last path; del and erase each path. Switches are gone already.
const lastOf: Files = (args, ctx) => (args.length >= 2 ? into(args[args.length - 1]!, args.slice(0, -1), ctx) : []);
const CMD_WRITERS: Record<string, Files> = { copy: lastOf, xcopy: lastOf, move: lastOf, del: (args, ctx) => args.filter((w) => !ctx.isDir(w)), erase: (args, ctx) => args.filter((w) => !ctx.isDir(w)) };
const CMD_READERS: Record<string, Files> = { type: (args) => args };

const READERS: Record<string, Files> = {
  cat: (args) => posix(args).positional,
  head: (args) => posix(args, ["-n", "-c"]).positional,
  tail: (args) => posix(args, ["-n", "-c", "-s"]).positional,
  less: (args) => posix(args).positional,
  more: (args) => posix(args).positional,
  sed: (args) => sedFiles(args, SED).read,
  gsed: (args) => sedFiles(args, SED).read,
};

// In PowerShell, cat and type are Get-Content (Bash's `type` names a command, not a file).
const getContent: Files = (args) => one(psArgs(args), ["path", "literalpath"]);
const PS_READERS: Record<string, Files> = { "get-content": getContent, gc: getContent, cat: getContent, type: getContent };

// ── Commands ─────────────────────────────────────────────────────────────────────────────────

// POSIX arguments: flags dropped (with the value of each flag in `valued`), the rest positional.
function posix(args: Word[], valued: string[] = []): { flags: string[]; positional: Word[] } {
  const flags: string[] = [];
  const positional: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!.text;
    if (t === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (t.startsWith("-") && t.length > 1) {
      flags.push(t);
      if (valued.includes(t)) i++;
    } else positional.push(args[i]!);
  }
  return { flags, positional };
}

// Which of a tool's words of letters edit in place, and which have the script after them.
interface InPlace {
  edits: RegExp;
  script: RegExp;
}
const SED: InPlace = { edits: /^-[nrEszu]*i/, script: /^-[a-zA-Z]*[ef]$/ };
const PERL: InPlace = { edits: /^-[acnpsStTuUwWXl0-7]*i/, script: /^-[a-zA-Z0-9]*[eE]$/ };

// sed / perl: the files after the script, which is the first positional unless -e or -f gave it.
// With -i they are written; sed without it reads them.
function sedFiles(args: Word[], tool: InPlace): { written: Word[]; read: Word[] } {
  let inplace = false;
  let script = false;
  const positional: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!.text;
    if (t === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (t.startsWith("--")) {
      if (t.startsWith("--in-place")) inplace = true;
      if (/^--(expression|file)(=|$)/.test(t)) {
        script = true;
        if (!t.includes("=")) i++;
      }
    } else if (t.startsWith("-") && t.length > 1) {
      if (tool.edits.test(t)) {
        inplace = true;
        // macOS's sed takes the copy's ending as the next word, an empty one for no copy.
        if (tool === SED && t.endsWith("i") && args[i + 1] && /^(\.\w+)?$/.test(args[i + 1]!.text)) i++;
      }
      if (tool.script.test(t)) {
        script = true;
        i++;
      }
    } else positional.push(args[i]!);
  }
  const files = positional.slice(script ? 0 : 1);
  return inplace ? { written: files, read: [] } : { written: [], read: files };
}

// gawk's `-i inplace` rewrites the files after the program, which -f gives too.
function awkFiles(args: Word[]): Word[] {
  if (!args.some((a, i) => /^(-i|--include=)inplace$/.test(a.text) || ((a.text === "-i" || a.text === "--include") && args[i + 1]?.text === "inplace"))) return [];
  const { flags, positional } = posix(args, ["-i", "--include", "-f", "--file", "-v", "--assign", "-F", "--field-separator"]);
  return positional.slice(flags.some((f) => /^(-f|--file)/.test(f)) ? 0 : 1).filter((w) => !/^[A-Za-z_]\w*=/.test(w.text));
}

// yq's -i rewrites the files after the expression.
function yqFiles(args: Word[]): Word[] {
  const { flags, positional } = posix(args, ["-o", "--output-format", "-p", "--input-format", "-I", "--indent", "--from-file", "--expression"]);
  if (!flags.some((f) => /^-[a-zA-Z]*i/.test(f) || f === "--inplace")) return [];
  const files = positional.slice(/^(e|eval|ea|eval-all)$/.test(positional[0]?.text ?? "") ? 1 : 0);
  return flags.some((f) => /^--(from-file|expression)/.test(f)) ? files : files.slice(1);
}

// sort's -o, alone, last of several letters, or with the file straight after it.
function sortedTo(args: Word[]): Word[] {
  return args.flatMap((a, i) => {
    const given = /^(?:-[bdfghiMnRruVcCmsz]*o|--output=)(.+)$/s.exec(a.text)?.[1];
    if (given) return [{ ...a, text: given }];
    return /^(-[bdfghiMnRruVcCmsz]*o|--output)$/.test(a.text) && args[i + 1] ? [args[i + 1]!] : [];
  });
}

// cp / mv / install: the last path. Two or more sources, or a target ending in a slash, is a
// folder: each source lands in it under its own name. -t (target first) and install -d are skipped.
function copyTarget(args: Word[], valued: string[], ctx: Ctx): Word[] {
  const { flags, positional } = posix(args, valued);
  if (flags.some((f) => f === "-d" || f === "-t" || f.startsWith("--target-directory") || f === "--directory")) return [];
  if (positional.length < 2) return [];
  return into(positional[positional.length - 1]!, positional.slice(0, -1), ctx);
}

// A copy's or move's target: itself, or, when it is a folder (one that is there, a trailing slash,
// . or .., or several sources), each source under its own name in it.
function into(target: Word, sources: Word[], ctx: Ctx): Word[] {
  const folder = sources.length !== 1 || /[\\/]$/.test(target.text) || target.text === "." || target.text === ".." || ctx.isDir(target);
  if (!folder) return [target];
  return sources.map((s) => ({ text: target.text.replace(/[\\/]+$/, "") + "/" + base(s.text), unsafe: target.unsafe || s.unsafe }));
}

// PowerShell's switches that take no value; any other -Name takes the next word.
const PS_SWITCHES = new Set(["force", "nonewline", "passthru", "append", "noclobber", "whatif", "confirm", "asbytestream", "verbose", "debug", "raw", "wait", "recurse", "container"]);

type PsValue = Word | true;
export interface PsArgs {
  named: Record<string, PsValue | undefined>;
  positional: Word[];
}

export function psArgs(args: readonly Word[]): PsArgs {
  const named: Record<string, PsValue | undefined> = Object.create(null);
  const positional: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const m = /^-([A-Za-z]+)(?::([\s\S]*))?$/.exec(args[i]!.text);
    if (!m) positional.push(args[i]!);
    else if (m[2] !== undefined) named[m[1]!.toLowerCase()] = { text: m[2], unsafe: args[i]!.unsafe };
    else if (PS_SWITCHES.has(m[1]!.toLowerCase())) named[m[1]!.toLowerCase()] = true;
    else named[m[1]!.toLowerCase()] = args[++i] || true;
  }
  return { named, positional };
}

function one({ named, positional }: PsArgs, keys: string[]): Word[] {
  const hit = keys.map((k) => named[k]).find((v): v is Word => !!v && v !== true) || positional[0];
  return hit ? [hit] : [];
}

function newItem(args: Word[]): Word[] {
  const parsed = psArgs(args);
  const type = parsed.named.itemtype || parsed.named.type;
  if (!type || type === true || type.text.toLowerCase() !== "file") return [];
  const [path] = one(parsed, ["path"]);
  const name = parsed.named.name;
  if (!name || name === true) return path ? [path] : [];
  return [path ? { text: path.text + "/" + name.text, unsafe: path.unsafe || name.unsafe } : name];
}

// ── Paths ────────────────────────────────────────────────────────────────────────────────────

function place(w: Word | undefined, dir: string | null, win: boolean, home: string | null = null): string | null {
  if (!w || w.unsafe || !w.text || w.text.startsWith("/dev/") || /^(nul|\$null)$/i.test(w.text)) return null;
  const tilde = /^~(?=[\\/]|$)/.test(w.text);
  if (w.text.startsWith("~") && !(tilde && home)) return null;
  const text = tilde ? normalize(home!) + w.text.slice(1) : w.text;
  const p = win ? text.replace(/^\/([a-zA-Z])(?=\/|$)/, (_, d: string) => d.toUpperCase() + ":") : text;
  if (isAbsolute(p)) return normalize(p);
  return dir ? join(dir, p) : null;
}

const base = (p: string) => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

// ── Reading the command ──────────────────────────────────────────────────────────────────────

// Simple commands as { words, writes }, split on ; && || | & ( ) and newlines, with the pipes, brackets
// and other ends between them. A word after a write redirect is a write; after any other redirect
// (input, stderr, a descriptor) it is dropped.
function segments(toks: Token[]): (Segment | Between)[] {
  const out: (Segment | Between)[] = [];
  let cur: Segment = { words: [], writes: [], inner: [] };
  let after: Op["op"] | null = null;
  const end = () => {
    if (cur.words.length || cur.writes.length || cur.inner.length) out.push(cur);
    cur = { words: [], writes: [], inner: [] };
    after = null;
  };
  for (const t of toks) {
    if (!("op" in t)) {
      if (t.inner) cur.inner.push(...t.inner);
      if (after === "write") cur.writes.push(t);
      else if (after === "here-string") cur.given = t.text;
      else if (after === "read") cur.isRead = true;
      else if (after !== "skip") cur.words.push(t);
      after = null;
    } else if (t.op === "heredoc") cur.given = t.body ?? "";
    else if (t.op === "write" || t.op === "read" || t.op === "skip" || t.op === "here-string") after = t.op;
    else {
      end();
      // A line may end after a pipe and go on with its next part.
      if (t.op !== ";" || out.at(-1) !== "|") out.push(t.op);
    }
  }
  end();
  return out;
}

// Words and operators. A word is unsafe when a variable, a command substitution or a glob outside
// quotes is in it.
function tokens(src: string, shell: Shell, everyRedirect: boolean): Token[] {
  const ps = shell === "powershell";
  const cmd = shell === "cmd";
  const out: Token[] = [];
  const heredocs: Heredoc[] = [];
  const run = new Map(substitutions(src, shell).map((r) => [r.from, r]));
  let word: Word | null = null;
  let i = 0;
  let begin = 0; // where the word being read started
  const add = (s: string, unsafe = false) => {
    word = word || { text: "", unsafe: false, start: begin };
    word.text += s;
    if (unsafe) word.unsafe = true;
  };
  const addRun = ({ from, to, text }: Substitution) => {
    add(src.slice(from, to), true);
    (word!.inner ??= []).push(text);
    return to;
  };
  const flush = () => {
    if (word) out.push({ ...word, end: i });
    word = null;
  };
  const op = (o: Op["op"]) => {
    flush();
    out.push({ op: o });
  };
  const escape = ps ? "`" : cmd ? "^" : "\\";
  const opened: boolean[] = []; // for each brace that is open, whether it began a block
  const compares = new Set<number>(); // where a `<` or `>` only compares
  let compared = 0; // how far that was looked for

  while (i < src.length) {
    if (!word) begin = i;
    const ch = src[i]!;
    if (everyRedirect && shell === "bash" && !word && i >= compared && (ch === "$" ? src.startsWith("((", i + 1) : (ch === "[" || ch === "(") && src[i + 1] === ch && beginsCommand(out.at(-1)))) {
      const { at, end } = comparisons(src, ch === "$" ? i + 1 : i);
      for (const one of at) compares.add(one);
      compared = end;
    }
    const runs = run.get(i);
    if (compares.has(i)) {
      flush();
      i++;
    } else if (runs) {
      i = addRun(runs);
    } else if (ch === "\n") {
      op(";");
      i = skipHeredocs(src, i + 1, heredocs);
      heredocs.length = 0;
    } else if (ch === " " || ch === "\t" || ch === "\r") {
      flush();
      i++;
    } else if (ch === "#" && !word && !cmd) {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (ch === escape) {
      if (src[i + 1] !== "\n") add(src[i + 1] || "");
      i += 2;
    } else if (ps && ch === "@" && !word && (src[i + 1] === "'" || src[i + 1] === '"') && /^\r?\n/.test(src.slice(i + 2))) {
      // A PowerShell here-string: its body is one word, up to a line starting with '@ or "@.
      const q = src[i + 1]!;
      const end = src.indexOf("\n" + q + "@", i + 2);
      const stop = end < 0 ? src.length : end;
      add(src.slice(i + 2, stop), q === '"' && src.slice(i + 2, stop).includes("$"));
      i = end < 0 ? src.length : end + 3;
    } else if (ch === "'" && !cmd) {
      let j = i + 1;
      let text = "";
      for (;;) {
        const k = src.indexOf("'", j);
        if (k < 0) {
          text += src.slice(j);
          j = src.length;
          break;
        }
        text += src.slice(j, k);
        j = k + 1;
        if (!(ps && src[j] === "'")) break;
        text += "'"; // PowerShell doubles a quote inside single quotes
        j++;
      }
      add(text);
      i = j;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') {
        const inside = run.get(j);
        if (inside) {
          j = addRun(inside);
          continue;
        }
        if (src[j] === escape && !cmd && j + 1 < src.length) {
          const n = src[j + 1]!;
          // Bash's backslash escapes only these inside double quotes; PowerShell's backtick any.
          if (ps || "$`\"\\\n".includes(n)) {
            if (n !== "\n") add(n);
            j += 2;
            continue;
          }
        }
        if (cmd ? src[j] === "%" : src[j] === "$" || (!ps && src[j] === "`")) add(src[j]!, true);
        else add(src[j]!);
        j++;
      }
      add("");
      i = j + 1;
    } else if ((cmd ? ch === "%" : ch === "$" || (!ps && ch === "`")) || ch === "*" || ch === "?") {
      add(ch, true);
      i++;
    } else if (ch === ";" || ch === "(" || ch === ")") {
      op(ch);
      i++;
    } else if (ch === "|") {
      op(src[i + 1] === "|" ? ";" : "|");
      i += src[i + 1] === "|" ? 2 : 1;
    } else if (ch === "&") {
      if (src[i + 1] === ">") {
        op(everyRedirect ? "write" : "skip"); // &> and &>>: stdout and stderr together
        i += src[i + 2] === ">" ? 3 : 2;
      } else {
        op(";");
        i += src[i + 1] === "&" ? 2 : 1;
      }
    } else if (ch === ">") {
      // A descriptor written straight before it (2>, PowerShell's *>) is not stdout.
      const w = word as Word | null;
      const fd = w && (/^\d+$/.test(w.text) || (ps && w.text === "*")) ? w.text : "1";
      if (fd !== "1" || (w && w.text === "1")) word = null;
      flush();
      i++;
      if (src[i] === ">") i++;
      if (src[i] === "&") {
        // >&2, 2>&1: a descriptor, not a file; Bash's `>& file` is its &>.
        op(everyRedirect && shell === "bash" && !/^\s*[\d$-]/.test(src.slice(i + 1, i + 9)) ? "write" : "skip");
        i++;
      } else {
        if (src[i] === "|") i++;
        op(fd === "1" || everyRedirect ? "write" : "skip");
      }
    } else if (ch === "<") {
      flush();
      if (shell === "bash" && src[i + 1] === "<" && src[i + 2] !== "<") {
        i += 2;
        const strip = src[i] === "-";
        if (strip) i++;
        const d = readDelimiter(src, i);
        const token: Op = { op: "heredoc" };
        out.push(token);
        heredocs.push({ delim: d.text, strip, token });
        i = d.end;
      } else {
        op(src[i + 1] === "<" ? "here-string" : "read");
        i += src[i + 1] === "<" ? 3 : 1;
      }
    } else if (ps && (ch === "{" || ch === "}")) {
      // Those of `${x}`, `@{ n = 1 }` and `HEAD@{1}` are no block's.
      const block: boolean = ch === "{" ? !/[$@]/.test(src[i - 1] ?? "") : (opened.pop() ?? true);
      if (ch === "{") opened.push(block);
      add(ch);
      if (block) (word!.braces ??= []).push({ at: word!.text.length - 1, typed: i });
      i++;
    } else {
      add(ch);
      i++;
    }
  }
  flush();
  return out;
}

// Whether a command begins after this token.
const beginsCommand = (before: Token | undefined) => !before || ("op" in before ? /^[;|()]$/.test(before.op) : ["if", "elif", "while", "until", "then", "do", "else", "!", "{", "time"].includes(before.text));

// Where each `<` and `>` of the `[[ … ]]` or `(( … ))` that begins at `from` is, but not those of a command
// in it (`$(wc -l < f)`), which are redirects; none when it never ends, or is a subshell in a subshell.
// `end`: how far it was looked through, so that nothing is twice.
function comparisons(src: string, from: number): { at: number[]; end: number } {
  const at: number[] = [];
  const test = src[from] === "[";
  // Past a quote that begins at `i`.
  const quote = (i: number): number => {
    const close = src[i]!;
    for (i++; i < src.length && src[i] !== close; i++) if (src[i] === "\\" && close !== "'") i++;
    return i;
  };
  // Past a pair of brackets that begins at `i`.
  const brackets = (i: number): number => {
    for (let deep = 0; i < src.length; i++) {
      if (src[i] === "\\") i++;
      else if (src[i] === "'" || src[i] === '"') i = quote(i);
      else if (src[i] === "(") deep++;
      else if (src[i] === ")" && --deep === 0) break;
    }
    return i;
  };
  for (let i = from + 2; i < src.length; i++) {
    const ch = src[i]!;
    if (src.startsWith(test ? "]]" : "))", i)) return { at, end: i };
    if (ch === "'" || ch === '"' || ch === "`") i = quote(i);
    else if (ch === "$" && src[i + 1] === "(") i = brackets(i + 1);
    else if (ch === "\\") i++;
    else if (ch === "<" || ch === ">") at.push(i);
    else if (!test && ch === "(") i = brackets(i);
    else if (!test && ch === ")") return { at: [], end: i };
  }
  return { at: [], end: src.length };
}

/** A part of a command that is a command line of its own: `$(…)`, `<(…)`, or what stands in backticks. */
export interface Substitution {
  /** Where it begins, and where what follows it does. */
  from: number;
  to: number;
  /** The command line. */
  text: string;
}

/** Every substitution in a command, those in double quotes and in one another too; none in cmd, which has none. */
export function substitutions(src: string, shell: Shell): Substitution[] {
  const found: Substitution[] = [];
  if (shell === "cmd" || !/[$<]\(|`/.test(src)) return found;
  const ps = shell === "powershell";
  // What is open here: a double quote, brackets, brackets with a sum in them, or a substitution's.
  const open: { is: '"' | "(" | "((" | "$("; from: number }[] = [];
  let heredocs: Heredoc[] = [];
  for (let i = 0; i < src.length; ) {
    const ch = src[i]!;
    const around = open.at(-1)?.is;
    const quoted = around === '"';
    if (ch === (ps ? "`" : "\\")) i += 2;
    else if (ch === "`") {
      let end = i + 1;
      while (end < src.length && src[end] !== "`") end += src[end] === "\\" ? 2 : 1;
      if (end < src.length) found.push({ from: i, to: end + 1, text: src.slice(i + 1, end).replace(/\\([\\`$])/g, "$1") });
      i = end < src.length ? end + 1 : i + 1;
    } else if (ps && !quoted && ch === "@" && /^["']\r?\n/.test(src.slice(i + 1, i + 4))) {
      const end = src.indexOf("\n" + src[i + 1] + "@", i + 2);
      i = end < 0 ? src.length : end + 3;
    } else if (ch === '"') {
      if (!quoted) open.push({ is: '"', from: i });
      // PowerShell doubles a quote inside double quotes.
      else if (ps && src[i + 1] === '"') i++;
      else open.pop();
      i++;
    } else if ((ch === "$" ? ps || src[i + 2] !== "(" : ch === "<" && !ps && !quoted) && src[i + 1] === "(") {
      open.push({ is: "$(", from: i });
      i += 2;
    } else if (quoted) i++;
    else if (ch === "'") {
      const end = src.indexOf("'", i + 1);
      i = end < 0 ? src.length : end + 1;
    } else if (ch === "(") {
      open.push({ is: around === "((" || src[i + 1] === "(" ? "((" : "(", from: i });
      i++;
    } else if (ch === ")") {
      const was = open.pop();
      if (was?.is === "$(") found.push({ from: was.from, to: i + 1, text: src.slice(was.from + 2, i) });
      i++;
    } else if (ch === "\n") {
      i = skipHeredocs(src, i + 1, heredocs);
      heredocs = [];
    } else if (!ps && ch === "<" && src[i + 1] === "<") {
      const heredoc = src[i + 2] !== "<" && around !== "((";
      i += src[i + 2] === "<" ? 3 : 2;
      if (!heredoc) continue;
      const strip = src[i] === "-";
      const d = readDelimiter(src, strip ? i + 1 : i);
      heredocs.push({ delim: d.text, strip });
      i = d.end;
    } else if (ch === "#" && /[\s;|&(]/.test(src[i - 1] ?? " ")) {
      while (i < src.length && src[i] !== "\n") i++;
    } else i++;
  }
  return found;
}

interface Heredoc {
  delim: string;
  strip: boolean;
  /** Where its body is told. */
  token?: { body?: string };
}

// A heredoc's delimiter word, quotes stripped.
function readDelimiter(src: string, i: number): { text: string; end: number } {
  while (src[i] === " " || src[i] === "\t") i++;
  let text = "";
  while (i < src.length && !/[\s;|&<>()]/.test(src[i]!)) {
    if (src[i] === "'" || src[i] === '"') {
      const k = src.indexOf(src[i]!, i + 1);
      const end = k < 0 ? src.length : k;
      text += src.slice(i + 1, end);
      i = end + 1;
    } else {
      if (src[i] !== "\\") text += src[i];
      i++;
    }
  }
  return { text, end: i };
}

// Past the bodies of the heredocs opened on the line that just ended, from `i`, each told to its token.
function skipHeredocs(src: string, i: number, heredocs: Heredoc[]): number {
  for (const h of heredocs) {
    const body: string[] = [];
    while (i < src.length) {
      const nl = src.indexOf("\n", i);
      const lineEnd = nl < 0 ? src.length : nl;
      let line = src.slice(i, lineEnd).replace(/\r$/, "");
      if (h.strip) line = line.replace(/^\t+/, "");
      i = nl < 0 ? src.length : nl + 1;
      if (line === h.delim) break;
      body.push(line);
    }
    if (h.token) h.token.body = body.join("\n");
  }
  return i;
}
