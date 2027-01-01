// What a colleague's session in Codex may not run besides what changes the code itself
// (hooks/multiplayer-why-refused.ts). A program that is left open and waits for what is typed: Codex's agent
// types into it with `write_stdin`, which no hook hears of, so whatever it has that program do goes unchecked.
// That is a shell or an interpreter with nothing to run, and an editor. And a patch typed as a command, which
// is Codex's own way to edit files.
//
// Not known here, and so let through: any other program that takes commands as it runs, such as a database's
// own prompt, a debugger, or a shell on another computer.

import type { ShellCommand, Word } from "../../data-layer/shell-writes.js";
import { named } from "../../hooks/multiplayer-read-only-named.js";
import { firstPlain, type Args, type Simple } from "../../hooks/multiplayer-read-only-words.js";

interface Prompt {
  /** Its options that take the next word. */
  valued?: readonly string[];
  /** One of these says what to run, or only asks something of it: nothing is left open. */
  runs: RegExp;
  /** One of these leaves it open whatever it runs. */
  stays?: RegExp;
}

// A script to run is a word of its own, as for all of them but cmd and PowerShell.
const SHELL: Prompt = { valued: ["--rcfile", "--init-file", "-O", "+O", "-o"], runs: /^(-[a-zA-Z]*c|--help|--version)$/, stays: /^-[a-zA-Z]*s$/ };
const PYTHON: Prompt = { valued: ["-W", "-X"], runs: /^(-[a-zA-Z]*[cmVh]|--version|--help.*)$/, stays: /^-[a-zA-Z]*i[a-zA-Z]*$/ };
const PROMPTS: Record<string, Prompt> = {
  ...Object.fromEntries(["bash", "sh", "zsh", "dash", "ksh", "fish", "csh", "tcsh"].map((name) => [name, SHELL])),
  node: { valued: ["-r", "--require", "--import", "--loader", "--experimental-loader", "--env-file", "-C", "--conditions"], runs: /^(-e|-p|-pe|-c|-v|-h|--(eval|print|check|test|run|version|help|v8-options)\b.*)$/, stays: /^(-i|--interactive)$/ },
  ipython: PYTHON,
  perl: { runs: /^-[a-zA-Z0-9]*[eEvVh]/ },
  ruby: { valued: ["-r", "-I"], runs: /^(-[a-zA-Z]*[evhS].*|--version|--help)$/ },
  irb: { runs: /^(-v|-h|--version|--help)$/ },
  php: { runs: /^(-[rvhimf]|--version|--help)$/, stays: /^(-a|--interactive)$/ },
  lua: { runs: /^-[ev]/, stays: /^-i$/ },
  wsl: { valued: ["-d", "--distribution", "-u", "--user", "--cd"], runs: /^(-[elvt]|--(?!distribution$|user$|cd$|system$).*)$/ },
};
const EDITORS = new Set(["vi", "vim", "nvim", "view", "nano", "pico", "micro", "emacs", "ed", "ex", "hx", "helix"]);

// PowerShell takes its options in any case, and as short as they stay clear.
const POWERSHELL_VALUED = /^-(ex\w*|ep|w\w*|v\w*|o\w*|i\w*|psc\w*|configurationn\w*|config|settings\w*|custom\w*)$/i;
const POWERSHELL_RUNS = /^-(c(o(m\w*)?)?|f(i\w*)?|e(c|n\w*)?|h\w*|\?)$/i;

function isOpenPowerShell(name: string, args: Args): boolean {
  for (let i = 0; i < args.length; i++) {
    const { text } = args[i]!;
    if (/^-noe/i.test(text)) return true;
    // `-Command -` reads what is typed.
    if (POWERSHELL_RUNS.test(text)) return args[i + 1]?.text === "-";
    if (name === "pwsh" && /^-v(ersion)?$/i.test(text)) return false;
    if (POWERSHELL_VALUED.test(text)) i++;
    else if (!text.startsWith("-")) return false;
  }
  return true;
}

function isOpenPrompt({ valued = [], runs, stays }: Prompt, args: Args): boolean {
  const script = firstPlain(args, valued);
  // What stands after the script is the script's own.
  for (const { text } of script < 0 ? args : args.slice(0, script)) {
    if (stays?.test(text)) return true;
    if (runs.test(text)) return false;
  }
  return script < 0;
}

function isLeftOpen(name: string, args: Args): boolean {
  if (EDITORS.has(name)) return !args.some(({ text }: Word) => text === "--version" || text === "--help");
  if (name === "cmd") return !args.some(({ text }) => /^\/{1,2}c/i.test(text));
  if (name === "powershell" || name === "pwsh") return isOpenPowerShell(name, args);
  if (name === "deno" || name === "bun") return args[0]?.text === "repl" || (name === "deno" && !args.length);
  const prompt = /^(python[\d.]*|py)$/.test(name) ? PYTHON : Object.hasOwn(PROMPTS, name) ? PROMPTS[name]! : null;
  return prompt !== null && isOpenPrompt(prompt, args);
}

/** Why a command is refused though it changes nothing itself, in words that go on from "since"; null for any other. */
export function opensToType({ name, args }: Simple, { isFed }: ShellCommand): string | null {
  if (name === "apply_patch" || name === "applypatch") return "`apply_patch` changes files";
  if (isFed || !isLeftOpen(name, args)) return null;
  return `${named({ name, args })} opens something to type into, and what is typed there isn't checked; run the command itself`;
}
