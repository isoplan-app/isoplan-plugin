// The commands that write or delete files by other means than those the shell reader knows
// (data-layer/shell-writes.ts, which says what a session edited, so leaves these out), for the read-only
// check (multiplayer-read-only.ts): patches, links, archives, downloads.

import { psArgs, type ShellCommand, type Word } from "../data-layer/shell-writes.js";
import { filesOrFolder, split, type Args, type Change } from "./multiplayer-read-only-words.js";

const files = (words: readonly (Word | undefined)[]): Change => {
  const named = words.filter((w): w is Word => w !== undefined);
  return named.length ? { files: named } : null;
};
const has = (flags: readonly string[], test: RegExp) => flags.some((f) => test.test(f));

const COMMANDS: Record<string, (args: Args) => Change> = {
  patch: (args) => {
    const { flags, plain, values } = split(args, ["-d", "--directory", "-i", "--input", "-o", "--output", "-p", "--strip", "-r", "--reject-file", "-F", "--fuzz"]);
    const to = values.get("-o") ?? values.get("--output") ?? plain[0] ?? values.get("-d") ?? values.get("--directory");
    return has(flags, /^--dry-run$/) || to?.text === "-" ? null : filesOrFolder(to ? [to] : []);
  },
  unlink: (args) => files(split(args).plain),
  mkdir: (args) => files(split(args, ["-m", "--mode"]).plain),
  robocopy: (args) => {
    const { switches, plain } = slashed(args);
    return has(switches, /^l$/i) ? null : files(has(switches, /^move?$/i) ? plain.slice(0, 2) : plain.slice(1, 2));
  },
  xcopy: (args) => {
    const { switches, plain } = slashed(args);
    return has(switches, /^l$/i) || !plain.length ? null : filesOrFolder(plain.slice(1, 2));
  },
  ln: (args) => {
    const { plain, values } = split(args, ["-t", "--target-directory", "-S", "--suffix"]);
    const into = values.get("-t") ?? values.get("--target-directory");
    return into ? files([into]) : plain.length > 1 ? files([plain.at(-1)]) : plain.length ? "its folder" : null;
  },
  dd: (args) => files(args.filter((a) => a.text.startsWith("of=")).map((a) => ({ ...a, text: a.text.slice(3) }))),
  truncate: (args) => files(split(args, ["-s", "--size", "-r", "--reference"]).plain),
  shred: (args) => files(split(args, ["-n", "--iterations", "-s", "--size"]).plain),
  tar: (args) => {
    const { flags, values } = split(args, ["-C", "--directory", "-f", "--file"]);
    const short = [...(/^-/.test(args[0]?.text ?? "-") ? [] : [args[0]!.text]), ...flags.filter((f) => /^-\w/.test(f))].join("");
    if (!short.includes("x") && !has(flags, /^--(extract|get)$/)) return null;
    if (short.includes("O") || has(flags, /^--to-stdout$/)) return null;
    const into = values.get("-C") ?? values.get("--directory");
    return filesOrFolder(into ? [into] : []);
  },
  unzip: (args) => {
    const { flags, plain, values } = split(args, ["-d", "-x", "-P"]);
    const into = values.get("-d");
    return !plain.length || has(flags, /^-[a-zA-Z]*[lptvzZ]/) ? null : filesOrFolder(into ? [into] : []);
  },
  gzip: zipped,
  gunzip: zipped,
  "7z": sevenZip,
  "7za": sevenZip,
  "7zz": sevenZip,
  rsync: (args) => {
    const { flags, plain } = split(args, ["-e", "--rsh", "-f", "--filter", "--exclude", "--include", "--exclude-from", "--include-from", "--files-from"]);
    return plain.length < 2 || has(flags, /^(--dry-run|--list-only|-[a-zA-Z]*n[a-zA-Z]*)$/) ? null : files([plain.at(-1)]);
  },
  curl: (args) => curled(args),
  wget: (args) => {
    const { flags, plain, values } = split(args, ["-O", "--output-document", "-P", "--directory-prefix", "-o", "--output-file", "-U", "--user-agent", "--header", "-t", "--tries", "-T", "--timeout"]);
    // `-qO-` and `-qO file`: the last of several letters takes what follows it.
    const at = args.findIndex((a) => /^-[a-zA-Z]*O/.test(a.text));
    const glued = at < 0 ? undefined : /^-[a-zA-Z]*O(.*)$/s.exec(args[at]!.text)![1];
    const to = values.get("--output-document") ?? (glued ? { ...args[at]!, text: glued } : at < 0 ? undefined : args[at + 1]) ?? values.get("-P") ?? values.get("--directory-prefix");
    return !plain.length || flags.includes("--spider") || to?.text === "-" ? null : filesOrFolder(to ? [to] : []);
  },
};

// The switches of Windows' own copying commands (`/E`, `//E` in Git Bash, `/R:2`), and the rest. `/tmp` is a folder.
function slashed(args: Args): { switches: string[]; plain: Word[] } {
  const isSwitch = (w: Word) => /^\/{1,2}(?!tmp$)[a-z?-]+(:\S*)?$/i.test(w.text);
  return { switches: args.filter(isSwitch).map((w) => w.text.replace(/^\/+/, "")), plain: args.filter((w) => !isSwitch(w)) };
}

// Both replace the file they are given, unless they write to what reads them.
function zipped(args: Args): Change {
  const { flags, plain } = split(args, ["-S", "--suffix"]);
  return has(flags, /^(-[a-zA-Z0-9]*[clt]|--stdout|--to-stdout|--list|--test$)/) ? null : files(plain.filter((w) => w.text !== "-"));
}

function sevenZip(args: Args): Change {
  if (!/^[xe]$/.test(split(args).plain[0]?.text ?? "") || args.some((a) => a.text === "-so")) return null;
  const into = args.find((a) => /^-o./.test(a.text));
  return filesOrFolder(into ? [{ ...into, text: into.text.slice(2) }] : []);
}

// curl's one-letter options that take a value: the rest of the word, or the next one.
const CURL_VALUED = "AbcCdDeEFhHKmoPQrtTuUwxXyYz";
const CURL_VALUED_LONG = ["--output", "--output-dir", "--header", "--data", "--data-raw", "--data-binary", "--request", "--user", "--user-agent", "--url", "--write-out", "--max-time", "--connect-timeout", "--retry", "--proxy", "--form", "--cookie", "--referer", "--cacert"];

function curled(args: Args): Change {
  const to: Word[] = [];
  let remoteName = false;
  let dir: Word | undefined;
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    const long = /^(--[\w-]+)(?:=(.*))?$/s.exec(word.text);
    if (long) {
      const value = long[2] !== undefined ? { ...word, text: long[2] } : CURL_VALUED_LONG.includes(long[1]!) ? args[++i] : undefined;
      if (long[1] === "--output" && value) to.push(value);
      if (long[1] === "--output-dir") dir = value;
      if (/^--remote-name(-all)?$/.test(long[1]!)) remoteName = true;
    } else if (/^-\w/.test(word.text)) {
      const letters = word.text.slice(1);
      const at = [...letters].findIndex((c) => CURL_VALUED.includes(c));
      if (letters.slice(0, at < 0 ? undefined : at).includes("O")) remoteName = true;
      if (at < 0) continue;
      const value = at < letters.length - 1 ? { ...word, text: letters.slice(at + 1) } : args[++i];
      if (letters[at] === "o" && value) to.push(value);
    }
  }
  if (remoteName) return filesOrFolder(dir ? [dir] : []);
  const written = to.filter((w) => w.text !== "-").map((w) => (dir && !/^([\\/]|[A-Za-z]:)/.test(w.text) && !w.unsafe ? { text: `${dir.text}/${w.text}`, unsafe: dir.unsafe } : w));
  return files(written);
}

// PowerShell's downloads, its unzip, and where a program it starts writes.
function powershellFiles(name: string, args: Args): Change {
  const { named, positional } = psArgs(args);
  const word = (key: string) => (named[key] && named[key] !== true ? (named[key] as Word) : undefined);
  if (/^(invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget)$/.test(name) && word("outfile")) return files([word("outfile")]);
  if (name === "expand-archive") {
    const into = word("destinationpath") ?? positional[word("path") || word("literalpath") ? 0 : 1];
    return filesOrFolder(into ? [into] : []);
  }
  if (/^(start-process|saps|start)$/.test(name)) return files([word("redirectstandardoutput"), word("redirectstandarderror")]);
  return null;
}

// PowerShell's own mkdir takes `-p` for its `-Path`.
function foldersMade(args: Args): Word[] {
  const { named, positional } = psArgs(args);
  const path = Object.entries(named).find(([key]) => "path".startsWith(key))?.[1];
  return [...(path && path !== true ? [path] : []), ...positional];
}

/** What one of these commands writes or deletes; null for any other command. */
export function fileChange(name: string, args: Args, shell: ShellCommand["shell"]): Change {
  if (name === "rmdir" || (name === "rd" && shell === "cmd")) return shell === "powershell" ? null : files(shell === "cmd" ? args.filter((a) => !/^\/[a-z]$/i.test(a.text)) : split(args).plain);
  if (shell !== "bash" && (name === "mkdir" || name === "md")) return files(shell === "cmd" ? args : foldersMade(args));
  const own = shell === "powershell" ? powershellFiles(name, args) : null;
  return own ?? (Object.hasOwn(COMMANDS, name) ? COMMANDS[name]!(args) : null);
}
