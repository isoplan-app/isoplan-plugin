// What a command runs in the end, for the read-only check (multiplayer-read-only.ts): the command behind one
// that only runs another (`sudo`, `xargs`, a loop, `npx`, `python -m`), those of find's `-exec`, and the text
// that `eval`, a shell and their like run as a command line.

import { assigned, commandName, psArgs, readAsShell, shellFiles, substitutions, type ShellCommand, type ShellLine, type ShellOptions, type Word } from "../data-layer/shell-writes.js";
import { isCodeTool } from "./multiplayer-read-only-code-tools.js";
import { isJsCommand, isJsManager, valuedOf } from "./multiplayer-read-only-packages.js";
import { firstPlain, type Args, type Simple } from "./multiplayer-read-only-words.js";

// The words that only run the command behind them (`sudo rm`, `do rm`, `xargs rm`), each with the flags of its
// own that take the next word.
const WRAPPERS: Record<string, readonly string[]> = {
  sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U", "-r", "-t"],
  env: ["-u", "--unset", "-C", "--chdir"],
  timeout: ["-k", "--kill-after", "-s", "--signal"],
  nice: ["-n", "--adjustment"],
  ionice: ["-c", "-n", "-p"],
  stdbuf: ["-i", "-o", "-e"],
  time: ["-f", "-o"],
  exec: ["-a"],
  xargs: ["-I", "-n", "-P", "-L", "-d", "-E", "-s", "-a", "--max-args", "--max-procs", "--delimiter", "--arg-file", "--replace"],
  "invoke-command": ["-computername", "-session", "-credential", "-argumentlist", "-inputobject", "-filepath", "-throttlelimit"],
  ...Object.fromEntries(["nohup", "setsid", "command", "then", "do", "else", "if", "elif", "while", "until", "!", "{", "foreach-object", "foreach", "%", "try", "catch", "finally"].map((name) => [name, []])),
};
/** How many find commands one may run in another before that can't be read. */
const FINDS_AT_MOST = 5;
/** How many commands may each only run the next, blocks in one another included, before that can't be read. */
const WRAPPERS_AT_MOST = 100;

/** A command in the end of another, or one whose own can't be read: `unread`. */
export type Behind = Simple & { unread?: true };
const unread = (name: string): Behind => ({ name, args: [], program: null, unread: true });

/** What a command runs in the end, one or more: the command behind its wrappers, and those of find's -exec. `outside`: whether a file is in no temporary folder. */
export const simplest = (c: ShellCommand, outside: (w: Word) => boolean): Behind[] => (c.shell === "powershell" ? inBlocks(c) : [c]).flatMap((each) => unwrapped(each, c.shell, outside));

// PowerShell's blocks go on after one another on a line, with spaces between them or without (`try{a}catch{b}`):
// what is in each, and what stands before it, the brace that opens it a word of its own. A block that a command is
// given, or a function is made of (`Start-Job { … }`), is a part of its own too.
function inBlocks({ args, program }: Simple): Simple[] {
  const parts: Word[][] = [[]];
  const blocks: Word[][] = [];
  let block: Word[] | null = null;
  const add = (w: Word) => {
    parts.at(-1)!.push(w);
    block?.push(w);
  };
  for (const w of program ? [program, ...args] : args) {
    if (!w.braces) {
      add(w);
      continue;
    }
    let [at, start] = [0, w.start];
    const upTo = (to: number, end: number | undefined) => {
      if (to > at) add({ text: w.text.slice(at, to), unsafe: w.unsafe, start, end });
    };
    for (const brace of w.braces) {
      upTo(brace.at, brace.typed);
      if (w.text[brace.at] === "{") {
        block = parts.at(-1)!.length ? [] : null;
        if (block) blocks.push(block);
        add({ text: "{", unsafe: false, start: brace.typed, end: brace.typed + 1 });
      } else {
        parts.push([]);
        block = null;
      }
      [at, start] = [brace.at + 1, brace.typed + 1];
    }
    upTo(w.text.length, w.end);
  }
  return [...parts, ...blocks].flatMap(([first, ...rest]) => (first ? [{ name: commandName(first), args: rest, program: first }] : []));
}

// A tool's own script for PowerShell is that tool (`npx.ps1`); one of any other name is a script.
function toolOf(name: string): string {
  const tool = name.replace(/\.ps1$/, "");
  return tool !== name && (isJsManager(tool) || isCodeTool(tool) || /^(npx|pnpx|bunx|corepack)$/.test(tool)) ? tool : name;
}

function unwrapped({ name, args, program }: Simple, shell: ShellCommand["shell"], outside: (w: Word) => boolean, finds = 0): Behind[] {
  for (let wrappers = 0; ; wrappers++) {
    if (wrappers > WRAPPERS_AT_MOST) return [unread(name)];
    const run = shell === "powershell" && program ? assigned([program, ...args]) : null;
    if (run) {
      program = run[0]!;
      args = run.slice(1);
      name = commandName(program);
    }
    name = shell === "powershell" && name === "icm" ? "invoke-command" : toolOf(name);
    // Which command a name of its own stands for from there on isn't followed.
    if (shell === "powershell" && /^(set-alias|new-alias|sal|nal)$/.test(name)) return [unread(name)];
    if (!Object.hasOwn(WRAPPERS, name)) {
      const behind = launched({ name, args, program });
      if (behind === null) break;
      if (behind === "nothing") return [];
      ({ name, args, program } = behind);
      continue;
    }
    const valued = WRAPPERS[name]!;
    let i = 0;
    for (; i < args.length && (args[i]!.text.startsWith("-") || /^[A-Za-z_]\w*=/.test(args[i]!.text)); i++) if (valued.includes(shell === "powershell" ? args[i]!.text.toLowerCase() : args[i]!.text)) i++;
    const given = args.slice(0, i);
    // `command -v yarn` only asks whether it is there.
    if (name === "command" && given.some((a) => /^-[a-z]*[vV]/.test(a.text))) return [];
    if (name === "timeout") i++; // how long
    if (name === "catch") while (args[i] && !args[i]!.text.startsWith("{")) i++; // what it catches
    const behind = args[i];
    // Its block is a command line; one that isn't there to read counts as text that can't be read.
    if (name === "invoke-command" && !behind?.text.startsWith("{")) return [unread(name)];
    if (!behind) return [];
    args = args.slice(i + 1);
    // Files xargs reads go last, unless it is told where; which they are can't be told.
    if (name === "xargs" && !given.some((a) => /^(-[Ii]|--replace)/.test(a.text))) args = [...args, { text: "$", unsafe: true }];
    name = commandName(behind);
    program = behind;
  }
  const found: Behind[] = [{ name, args, program }];
  if (name !== "find") return found;
  const behind = executed(args, outside);
  if (behind.length && finds === FINDS_AT_MOST) return [...found, unread(name)];
  return [...found, ...behind.flatMap((each) => unwrapped(each, shell, outside, finds + 1))];
}

// A tool's name as a package runner is given it: without its version.
const toolName = (w: Word) => commandName({ ...w, text: w.text.replace(/(?<=.)@[^@/\\]*$/, "") });

// The command that a runner of a project's tools, or of Python's modules, starts; "nothing" when it starts
// none, and null for a command that is no such runner. A script of the project's stays with the runner:
// what it does can't be told.
function launched({ name, args, program }: Simple): Simple | "nothing" | null {
  const from = (at: number, valued: readonly string[] = []): Simple | "nothing" => {
    const rest = args.slice(at);
    const line = rest.findIndex((a) => a.text === "-c" || a.text === "--call");
    const tool = firstPlain(rest, valued);
    if (line >= 0 && (tool < 0 || line < tool)) return rest[line + 1] ? { name: "sh", args: [{ text: "-c", unsafe: false }, rest[line + 1]!], program: null } : "nothing";
    return tool < 0 ? "nothing" : { name: toolName(rest[tool]!), args: rest.slice(tool + 1), program: rest[tool]! };
  };
  if (name === "npx" || name === "bunx" || name === "pnpx") return from(0, ["-p", "--package", "-w", "--workspace"]);
  if (name === "uvx") return from(0, ["--from", "--with", "-p", "--python"]);
  if (name === "corepack") return isJsManager(args[0]?.text ?? "") ? from(0) : null;
  if (/^(python[\d.]*|py)$/.test(name)) {
    const module = args.findIndex((a) => a.text === "-m");
    const run = module >= 0 && firstPlain(args, ["-W", "-X"]) === module + 1 ? from(module + 1) : null;
    // A module is the one of the Python that runs it.
    return run && run !== "nothing" ? { ...run, program } : run;
  }
  const at = firstPlain(args, valuedOf(name));
  if (at < 0) return null;
  const command = args[at]!.text;
  if (isJsManager(name)) {
    if (command === "exec" || command === "dlx" || command === "x") {
      const run = from(at + 1, ["-p", "--package", "-w", "--workspace"]);
      // What comes after `--` is for the tool, without that.
      const dashes = run === "nothing" ? -1 : run.args.findIndex((a) => a.text === "--");
      return run === "nothing" || dashes < 0 ? run : { ...run, args: run.args.filter((_, i) => i !== dashes) };
    }
    if (command === "workspace" && name === "yarn") return args[at + 2] ? { name, args: args.slice(at + 2), program } : "nothing";
    // A tool of the project's by its name: after `run`, or for all but npm on its own.
    const script = command === "run" || command === "run-script" ? firstPlain(args.slice(at + 1)) + at + 1 : name === "npm" || isJsCommand(command) ? -1 : at;
    return script > at - 1 && args[script] && isCodeTool(toolName(args[script]!)) ? { name: toolName(args[script]!), args: args.slice(script + 1), program: args[script]! } : null;
  }
  if (name === "uv" && command === "tool" && args[at + 1]?.text === "run") return from(at + 2, ["--from", "--with", "-p", "--python"]);
  if (name === "uv" && command === "run") return from(at + 1, ["--with", "--with-requirements", "--extra", "--group", "--project", "--directory", "--package", "-p", "--python", "--env-file"]);
  if ((name === "poetry" || name === "pipenv") && command === "run") return from(at + 1);
  if ((name === "bundle" || name === "composer") && command === "exec") return from(at + 1);
  return null;
}

// The commands find runs on what it finds. `{}` is a file in a folder it starts in: in one outside the temporary
// folders, when there is one.
function executed(args: Args, outside: (w: Word) => boolean): Simple[] {
  const starts = startsOf(args);
  const from = starts.find((w) => outside(w)) ?? starts[0] ?? { text: ".", unsafe: false };
  const file = from.text.slice(0, 1000).replace(/[\\/]+$/, "") + "/found";
  const found: Simple[] = [];
  for (let i = 0; i < args.length; i++) {
    const program = args[i + 1];
    if (!/^-(exec|ok)(dir)?$/.test(args[i]!.text) || !program) continue;
    const words: Word[] = [];
    for (i += 2; i < args.length && args[i]!.text !== ";" && args[i]!.text !== "+"; i++) {
      const w = args[i]!;
      words.push(w.text.includes("{}") ? { ...w, text: w.text.replaceAll("{}", file), unsafe: w.unsafe || from.unsafe } : w);
    }
    found.push({ name: commandName(program), args: words, program });
  }
  return found;
}
/** The folders find looks in. */
export const startsOf = (args: Args) => {
  const at = args.findIndex((a) => /^[-(!]/.test(a.text));
  return at < 0 ? args : args.slice(0, at);
};

// Whether a command line is nothing but what a variable holds, or what another command prints.
function onlyUnknown(text: string): boolean {
  const line = text.trim();
  return /^\$(\w+|\{[^{}]*\}|[@*])$/.test(line) || substitutions(line, "bash").some((s) => s.from === 0 && s.to === line.length);
}
const readable = (text: string, as: ShellOptions): ShellLine => (/^\s*([$`]|$)/.test(text) ? "unread" : { text, as });

/** The command line that a shell, `eval`, Invoke-Expression or Start-Process runs; null for any other command. */
export function lineRun({ name, args }: Simple, { shell, runs }: Pick<ShellCommand, "shell" | "runs">): ShellLine {
  const own = runs(name, args);
  if (own) return own !== "unread" && own.unsafe && onlyUnknown(own.text) ? "unread" : own;
  if (shell === "bash") {
    if (name === "eval") return !args.length || (args.length === 1 && printsSettings(args[0]!)) ? null : readable(args.map((a) => a.text).join(" "), {});
    return (name === "source" || name === ".") && args[0]?.text.startsWith("<(") ? "unread" : null;
  }
  if (shell !== "powershell") return null;
  if (name === "invoke-expression" || name === "iex") {
    const { named, positional } = psArgs(args);
    return readable(named.command && named.command !== true ? named.command.text : positional.map((a) => a.text).join(" "), { powershell: true });
  }
  return /^(start-process|saps|start)$/.test(name) ? started(args) : null;
}

// The commands that print a shell's settings, for it to run: they put the right Node or Python on the path.
// Each with how the words after it begin.
const PRINTS_SETTINGS = ["fnm env", "pyenv init", "pyenv virtualenv-init", "rbenv init", "nodenv init", "direnv export", "direnv hook", "conda shell.", "opam env", "mise activate", "mise env", "brew shellenv", "ssh-agent"];

// Whether a word is nothing but one `$(…)`, or backticks, that runs one of those and no more.
function printsSettings(w: Word): boolean {
  const [line, more] = w.inner ?? [];
  if (line === undefined || more !== undefined || (w.text !== `$(${line})` && w.text !== `\`${line}\``)) return false;
  const commands: ShellCommand[] = [];
  shellFiles(line, null, { onCommand: (c) => void commands.push(c) });
  const [only, another] = commands;
  if (!only || another) return false;
  const typed = [only.name, only.args[firstPlain(only.args)]?.text ?? ""].join(" ").trim();
  return PRINTS_SETTINGS.some((p) => typed === p || (typed.startsWith(p) && (p.endsWith(".") || !p.includes(" "))));
}

// Start-Process's own options: those that take a value, then those that don't. The rest is the program, and what
// it is given, with commas between.
const STARTS_VALUED = /^-(windowstyle|workingdirectory|verb|credential|redirectstandard(input|output|error))$/i;
const STARTS_SWITCH = /^-(wait|nonewwindow|passthru|usenewenvironment|loaduserprofile|argumentlist|args|filepath)$/i;

function started(args: Args): ShellLine {
  const words: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    if (STARTS_VALUED.test(args[i]!.text)) i++;
    else if (!STARTS_SWITCH.test(args[i]!.text)) words.push(args[i]!);
  }
  const [program, ...rest] = words;
  if (!program) return "unread";
  const given = rest.map((w) => w.text).join(" ").replace(/,/g, " ").trim();
  const as = readAsShell(commandName(program));
  if (!as) return readable(`${program.text} ${given}`, { powershell: true });
  const text = /(?:^|\s)(?:\/[ck]|-(?:command|[a-z]*c))\s+(.+)$/is.exec(given)?.[1];
  if (text) return readable(text, as);
  // A script it is given is let through, as `bash script.sh` is.
  return !given || given.startsWith("$") || /(^|\s)-e/i.test(given) ? "unread" : null;
}
