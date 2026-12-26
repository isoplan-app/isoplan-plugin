// A colleague's session in a multiplayer session is there to read the code and run it, not to change it
// (isoplan-app#530). Its command line leaves the editing tools out; this refuses them in one opened by hand too,
// and the usual shell commands that change code, for the main agent and its subagents alike, from the runner's
// word or the office's that this session is a colleague's until the process ends. A copy of one is asked about
// before its first such call, which can come before either's word (multiplayer-copied.ts).
//
// Refused in a shell, outside the system's temporary folders:
// - writing or deleting a file or folder, one that can't be placed included (a glob, a variable, what another
//   command finds or pipes to it): what shellFiles() reads, and multiplayer-read-only-files.ts;
// - the git and gh commands that change the code, its history or a pull request (-git.ts, -gh.ts), those that change it
//   on the remote from a temporary folder too, the tools that rewrite code (-code-tools.ts), and the package managers'
//   installs (-packages.ts);
// - any of those behind a command that only runs another, and text run as a command (-behind.ts), which is refused
//   too when it can't be read, as what a pipe gives a shell.
// The refusal says which command it was and why (-named.ts), and how it would go through, for one that can.
//
// It is a heuristic, as shell-writes.ts is, and nobody is promised more. These aren't checked, and can still write:
// the tools of other plugins and of MCP servers (one for GitHub can merge a pull request), a script, a test, an
// inline program (`node -e`), and a tool named in none of the lists.

import { isAbsolute } from "../data-layer/git.js";
import { psArgs, shellFiles, type ShellCommand, type Word } from "../data-layer/shell-writes.js";
import type { Host, ToolCallInput } from "./host.js";
import { knowsIfCopied } from "./multiplayer-copied.js";
import { lineRun, simplest, startsOf } from "./multiplayer-read-only-behind.js";
import { codeToolChange } from "./multiplayer-read-only-code-tools.js";
import { fileChange } from "./multiplayer-read-only-files.js";
import { ghChange } from "./multiplayer-read-only-gh.js";
import { gitChange, gitThatRuns, withoutWorkTree } from "./multiplayer-read-only-git.js";
import { named, optionToBlame } from "./multiplayer-read-only-named.js";
import { installThatRuns, packageChange } from "./multiplayer-read-only-packages.js";
import { inTemporary, isTemporary, withTemporary } from "./multiplayer-read-only-temporary.js";
import { onlyHelps, type Args, type Change, type Simple } from "./multiplayer-read-only-words.js";
import { looksAtWorkOf, looksAtItNoMore } from "./multiplayer-state.js";

// Both lists' tools are named again where register.ts registers this check, as Claude Code reads them there.
const EDITING_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit", "EnterWorktree"]);
// Each runs its `command` in a shell.
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "Monitor"]);
// shellFiles() reads nothing of a longer one, so this can't tell what it writes.
const READ_AT_MOST = 32768;
// How many command lines deep, each run by the one before (`bash -c`, `eval`), a command is read.
const LINES_AT_MOST = 6;

/** Why the call is refused, or null when it may run. Only a colleague's session is ever refused. */
export async function refusedHere($: Host, e: ToolCallInput): Promise<string | null> {
  await knowsIfCopied($);
  const owner = looksAtWorkOf();
  if (owner === null) return null;
  if (EDITING_TOOLS.has(e.tool)) return readOnlyText(owner, `the ${e.tool} tool changes files`, looksAtItNoMore());
  if (!SHELL_TOOLS.has(e.tool) || typeof e.command !== "string") return null;
  const machine = await machineFolders($);
  const why = whyRefused(e.command, await $.session.cwd(), { ...machine, powershell: e.tool === "PowerShell" });
  return why === null ? null : readOnlyText(owner, why, looksAtItNoMore());
}

/**
 * What a refused call answers, in a colleague's session: why it was refused (`why` goes on from "since"), and what
 * to do instead. `over`: the multiplayer session has ended, or stayed with an earlier conversation, which is one
 * text for both, true of each.
 */
export const readOnlyText = (owner: string, why: string, over = false) =>
  over
    ? `Isoplan: this session was opened to look at ${owner}'s work, and stays read-only. This wasn't run, since ${why}. Trying something out in the system's temporary folder, with a shell command, still works. If your person wants to change code of their own, tell them to open a new Claude Code window for it.`
    : `Isoplan: this session looks at ${owner}'s work in a multiplayer session, to read the code and run it, not to change it. This wasn't run, since ${why}. Say what you would change instead. To try something out, write it in the system's temporary folder with a shell command: the file tools are refused there too.`;

/** The check itself failed, so whether this call changes the code isn't known: refused in a colleague's session, and null in any other. */
export function readOnlyFailed(): { deny: string } | null {
  const owner = looksAtWorkOf();
  return owner === null ? null : { deny: readOnlyText(owner, "Isoplan's check of what it would change failed", looksAtItNoMore()) };
}

interface Folders {
  home: string | null;
  temporary: string[];
}

// The home folder and the temporary ones, from Claude Code's environment.
async function machineFolders($: Host): Promise<Folders> {
  try {
    // Each name written out at its call: Claude Code reads only those. Throws when the host has no env.get.
    const [HOME, USERPROFILE, TMPDIR, TEMP, TMP] = await Promise.all([$.env!.get!("HOME"), $.env!.get!("USERPROFILE"), $.env!.get!("TMPDIR"), $.env!.get!("TEMP"), $.env!.get!("TMP")]);
    return { home: HOME || USERPROFILE || null, temporary: [TMPDIR, TEMP, TMP].filter((p): p is string => !!p && isAbsolute(p)) };
  } catch {
    return { home: null, temporary: [] };
  }
}

/**
 * Why the command is refused, in words that go on from "since"; null when it may run. It is refused when it changes
 * the code in one of the ways this knows: it writes or deletes outside the temporary folders, or has a tool do it.
 */
export function whyRefused(command: string, cwd: string | null, o: Folders & { powershell?: boolean; cmd?: boolean; environment?: string | null; windows?: boolean }, lines = 0): string | null {
  const text = command.length > READ_AT_MOST ? command : withTemporary(command, o.powershell ? "powershell" : o.cmd ? "cmd" : "bash", o.temporary);
  if (text.length > READ_AT_MOST) return "the command is too long to be checked; split it into shorter ones";
  const commands: ShellCommand[] = [];
  let unread = false;
  shellFiles(text, cwd, { powershell: o.powershell, cmd: o.cmd, home: o.home, environment: o.environment, windows: o.windows, everyRedirect: true, onCommand: (c) => void commands.push(c), onUnread: () => (unread = true) });
  for (const c of commands) {
    const why = whyOf(c, o, lines);
    if (why !== null) return why;
  }
  return unread ? unreadable("a command in `$( )`") : null;
}

const unreadable = (what: string) => `what ${what} would run can't be read beforehand; type that command out in full`;
const OUTSIDE = "outside the system's temporary folder";

// Why one simple command is refused.
function whyOf(c: ShellCommand, { home, temporary }: Folders, lines: number): string | null {
  const isIn = (p: string | null) => p !== null && inTemporary(p, temporary);
  const outside = (w: Word, place: (w: Word) => string | null = c.place) => !isDevice(w.text) && !isTemporary(w, place, temporary);
  const behind = simplest(c, outside);
  if (c.outputs.some((w) => outside(w))) {
    const from = behind[0] ?? c;
    // Of a loop or a group of commands, only its last word is known here.
    return `${/^(|done|fi|esac|\})$/.test(from.name) ? "its output" : `the output of ${named(from)}`} goes, or may go, to a file ${OUTSIDE}`;
  }
  for (const each of behind) {
    const { name, args, program } = each;
    const line = each.unread ? "unread" : lineRun(each, c);
    if (line === "unread" || (line && lines === LINES_AT_MOST)) return unreadable(named({ name, args: [] }));
    if (line) {
      const why = whyRefused(line.text, c.runsIn(name, args), { home, temporary, environment: c.environment, windows: c.windows, ...line.as }, lines + 1);
      if (why !== null) return why;
    }
    // Its own pip installs into a virtual environment, wherever it runs.
    const environment = program && /[\\/]/.test(program.text) && name !== "uv" ? !outside(program) : isIn(c.environment);
    const refused = (args: Args): boolean => {
      const change = changeOf({ ...each, args }, c.shell, environment);
      const folder = c.runsIn(name, args);
      // Git names its files from the folder it is pointed at.
      const placed = name === "git" ? (w: Word) => c.place(w, folder) : c.place;
      const files = change !== null && typeof change === "object" ? change.files : [];
      return (
        change === "anywhere" ||
        (change === "its folder" && !(isIn(folder) && (name !== "git" || isIn(c.runsIn(name, withoutWorkTree(args)))))) ||
        files.some((w) => outside(w, placed)) ||
        [...c.writes(name, args), ...alsoWritten(name, args, c)].some((w) => outside(w)) ||
        deletesOutside(name, args, c, outside)
      );
    };
    if (!refused(args)) continue;
    const option = optionToBlame(args, refused);
    const install = option === null ? installThatRuns(name, args) : null;
    if (install) return `${named(each)} can install more than the lockfile says; \`${install}\` goes through`;
    const instead = name === "git" ? gitThatRuns(args) : null;
    return `${named(each, option)} changes, or may change, something ${OUTSIDE}${instead ? `; ${instead}` : ""}`;
  }
  return null;
}

// What a command changes that the shell reader doesn't know of. Each list says what it leaves out.
function changeOf({ name, args }: Simple, shell: ShellCommand["shell"], inTemporaryEnvironment: boolean): Change {
  if (name === "git") return gitChange(args);
  if (name === "gh") return ghChange(args);
  return onlyHelps(args) ? null : (fileChange(name, args, shell) ?? codeToolChange(name, args) ?? packageChange(name, args, { inTemporary: inTemporaryEnvironment }));
}

// Where output goes to be dropped or shown, which is no file.
const isDevice = (text: string) => /^(\/dev\/\S+|nul|\$null)$/i.test(text);

// PowerShell's commands that change the file they are given, those that write into it, and those that copy it.
const PS_CHANGES = new Set(["remove-item", "ri", "rm", "rmdir", "rd", "del", "erase", "clear-content", "clc", "rename-item", "ren", "rni", "move-item", "move", "mv", "mi"]);
const PS_PUTS = new Set(["set-content", "sc", "add-content", "ac"]);
const PS_COPIES = new Set(["copy-item", "copy", "cp", "cpi"]);
// What came down the pipe, which could be anywhere.
const PIPED: Word = { text: "$_", unsafe: true };

// What a command writes that shellFiles() doesn't count: a file moved away, a folder named before what goes in
// it, and PowerShell's and cmd's own ways to empty, rename or make a file, or to change those piped to them.
function alsoWritten(name: string, args: Args, c: ShellCommand): Args {
  if (c.shell === "cmd") return name === "ren" || name === "rename" || name === "move" ? args.filter((a) => !/^\/[a-z-]+$/i.test(a.text)).slice(0, 1) : [];
  if (c.shell === "powershell") {
    const { named, positional } = psArgs(args);
    const path = [named.path, named.literalpath].find((v): v is Word => !!v && v !== true) ?? positional[0];
    if (PS_CHANGES.has(name) || PS_PUTS.has(name)) return [path ?? PIPED];
    if (PS_COPIES.has(name)) {
      // Into the folder it runs in, with none named.
      const into = Object.entries(named).find(([key]) => key.length > 2 && "destination".startsWith(key))?.[1];
      return into && into !== true ? [into] : path && positional.length > (named.path || named.literalpath ? 0 : 1) ? [] : [PIPED];
    }
    if (name === "tee-object") {
      const file = [named.filepath, named.literalpath].find((v): v is Word => !!v && v !== true) ?? (named.variable ? undefined : positional[0]);
      return file ? [file] : [];
    }
    if (name !== "new-item" && name !== "ni") return [];
    const type = named.itemtype ?? named.type;
    if (type && type !== true && /^(directory|d)$/i.test(type.text)) return [];
    const called = named.name && named.name !== true ? named.name : undefined;
    return path ? [path] : called ? [called] : [];
  }
  if (!["cp", "mv", "install"].includes(name)) return [];
  const into = args.flatMap((a, i) => {
    const given = /^--target-directory=(.+)$/s.exec(a.text)?.[1];
    return given ? [{ ...a, text: given }] : (a.text === "-t" || a.text === "--target-directory") && args[i + 1] ? [args[i + 1]!] : [];
  });
  return name === "mv" ? args.filter((a) => !a.text.startsWith("-")) : into;
}

// Whether it deletes a folder outside the temporary ones, or one that isn't said.
function deletesOutside(name: string, args: Args, c: ShellCommand, outside: (w: Word) => boolean): boolean {
  const gone = foldersDeleted(name, args, c);
  return gone !== null && (!gone.length || gone.some((w) => outside(w)));
}

// The folders a command deletes with all in them; null for one that deletes none.
function foldersDeleted(name: string, args: Args, c: ShellCommand): Args | null {
  const flags = args.filter((a) => a.text.startsWith("-") || (c.shell === "cmd" && /^\/[a-z]$/i.test(a.text)));
  const rest = args.filter((a) => !flags.includes(a));
  if (c.shell === "cmd") return ["rd", "rmdir", "del", "erase"].includes(name) && flags.some((f) => /^\/s$/i.test(f.text)) ? rest : null;
  if (name === "find") {
    if (!args.some((a, i) => a.text === "-delete" || (/^-(exec|execdir|ok)$/.test(a.text) && args[i + 1]?.text === "rm"))) return null;
    return startsOf(args);
  }
  const powershell = c.shell === "powershell" ? ["rm", "ri", "rd", "rmdir", "del", "erase"].includes(name) : false;
  if (name === "remove-item" || powershell) return flags.some((f) => /^-r(e(c(u(r(se?)?)?)?)?)?(:|$)/i.test(f.text)) ? rest.filter((w) => !/^(ignore|silentlycontinue|stop|continue)$/i.test(w.text)) : null;
  if (name === "rm") return flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f.text) || f.text === "--recursive") ? rest : null;
  return null;
}
