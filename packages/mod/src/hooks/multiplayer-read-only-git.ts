// The git commands that change the working tree, the index, the history, a branch or a setting, for the
// read-only check (multiplayer-read-only.ts). Many of git's commands do both, by their options: `git branch`
// lists and `git branch x` makes one. What isn't named here is let through.

import { filesOrFolder, firstPlain, isOn, split, type Args, type Change } from "./multiplayer-read-only-words.js";

// Whatever they are given, but for a dry run.
const ALWAYS = new Set(["add", "am", "checkout", "checkout-index", "cherry-pick", "citool", "clean", "commit", "fast-import", "filter-branch", "filter-repo", "flow", "gc", "maintenance", "merge", "mv", "prune", "pull", "read-tree", "rebase", "repack", "reset", "restore", "revert", "rm", "stage", "subtree", "switch", "update-index", "update-ref"]);

const HAS_DRY_RUN = new Set(["add", "clean", "commit", "fetch", "mv", "notes", "prune", "pull", "push", "reflog", "remote", "rm", "stage", "worktree"]);
// `-n`, alone or among others, is a dry run for these: for `git commit` it skips the hooks.
const HAS_SHORT_DRY_RUN = new Set(["add", "clean", "mv", "notes", "prune", "push", "reflog", "remote", "rm", "stage", "worktree"]);
const SHORT_DRY_RUN = /^-[46AdfikqruvxX]*n[46AdfiknqruvxX]*$/;
// The options of `git commit` that take the next word, alone or last of several letters: a message may read like an option.
const COMMIT_VALUED = /^(-[a-zA-Z]*[mFtCc]|--(message|file|template|reuse-message|reedit-message|author|date|fixup|squash|trailer))$/;

const LISTS_REFS = /^(-l|-n\d*|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/;
const REF_LIST_VALUES = ["--sort", "--format", "--contains", "--no-contains", "--merged", "--no-merged", "--points-at"];

// The first word after the command, when it is one that only shows.
const shows = (...names: string[]) => (args: Args): Change => {
  const first = split(args, ["--ref"]).plain[0]?.text;
  return first === undefined || names.includes(first) ? null : "its folder";
};

const SOMETIMES: Record<string, (args: Args) => Change> = {
  apply: (args) => (args.some((a) => /^--(check|stat|numstat|summary)$/.test(a.text)) && !args.some((a) => a.text === "--apply") ? null : "its folder"),
  archive: (args) => {
    const file = split(args, ["-o", "--output"]).values;
    const to = file.get("--output") ?? file.get("-o");
    return to ? { files: [to] } : null;
  },
  bisect: shows("log", "view", "visualize", "terms", "help"),
  bundle: (args) => {
    const [action, file] = split(args).plain;
    return action?.text === "create" && file && file.text !== "-" ? { files: [file] } : null;
  },
  branch: (args) => {
    const { flags, plain } = split(args, REF_LIST_VALUES);
    if (flags.some((f) => /^-[a-zA-Z]*[dDfmMcCut]/.test(f) || /^--(delete|force|move|copy|set-upstream-to|set-upstream|unset-upstream|edit-description|track|no-track|create-reflog)$/.test(f))) return "its folder";
    return !plain.length || flags.some((f) => LISTS_REFS.test(f) || /^-[a-z]*[ar]/.test(f) || /^--(all|remotes|show-current)$/.test(f)) ? null : "its folder";
  },
  clone: (args) => {
    const [, to] = split(args, ["--depth", "-b", "--branch", "-o", "--origin", "-c", "--config", "--reference", "--reference-if-able", "--filter", "-j", "--jobs", "--template", "-u", "--upload-pack", "--separate-git-dir", "--shallow-since", "--shallow-exclude"]).plain;
    return filesOrFolder(to ? [to] : []);
  },
  config: (args) => {
    const { flags, plain, values } = split(args, ["--type", "--default", "-f", "--file", "--blob", "--value", "--comment", "--url"]);
    const first = plain[0]?.text;
    const has = (test: RegExp) => flags.some((f) => test.test(f));
    const sets = has(/^(--add|--unset|--unset-all|--replace-all|--rename-section|--remove-section|--edit|-e)$/) || /^(set|unset|rename-section|remove-section|edit)$/.test(first ?? "") || (plain.length > 1 && first !== "get" && first !== "list" && !has(/^(--get.*|--list|-l)$/));
    if (!sets) return null;
    if (has(/^--(global|system)$/)) return "anywhere";
    const file = values.get("--file") ?? values.get("-f");
    return filesOrFolder(file ? [file] : []);
  },
  // It brings what others made into the remote's own branches here, which changes no work; `a:b` writes the branch b.
  fetch: (args) => {
    const refs = split(args, ["--depth", "--deepen", "--shallow-since", "--shallow-exclude", "-j", "--jobs", "-o", "--server-option", "--upload-pack", "--refmap", "--filter", "--negotiation-tip"]).plain.slice(1);
    return refs.some((r) => /^[^:]*:(?!refs\/remotes\/).+/.test(r.text)) ? "its folder" : null;
  },
  "format-patch": (args) => {
    const { flags, values } = split(args, ["-o", "--output-directory"]);
    const to = values.get("-o") ?? values.get("--output-directory");
    return flags.includes("--stdout") ? null : filesOrFolder(to ? [to] : []);
  },
  init: (args) => filesOrFolder(split(args, ["-b", "--initial-branch", "--template", "--separate-git-dir", "--object-format"]).plain),
  lfs: shows("ls-files", "status", "env", "logs", "version"),
  "merge-file": (args) => {
    const given = split(args, ["-L"]);
    return isOn(given, "-p", "--stdout") ? null : { files: given.plain.slice(0, 1) };
  },
  mergetool: (args) => (args.some((a) => a.text === "--tool-help") ? null : "its folder"),
  notes: shows("list", "show", "get-ref"),
  reflog: (args) => (/^(expire|delete)$/.test(split(args).plain[0]?.text ?? "") ? "its folder" : null),
  remote: (args) => (/^(add|remove|rm|rename|set-url|set-head|set-branches)$/.test(split(args).plain[0]?.text ?? "") ? "its folder" : null),
  // It goes to the remote, whatever folder it runs in.
  push: () => "anywhere",
  replace: (args) => (split(args).plain.length && !args.some((a) => a.text === "-l" || a.text === "--list") ? "its folder" : null),
  rerere: (args) => (/^(clear|forget|gc)$/.test(split(args).plain[0]?.text ?? "") ? "its folder" : null),
  "sparse-checkout": shows("list", "check-rules"),
  // A repo has one list of them for all its worktrees: from one in a temporary folder, these two throw away what the person put there.
  stash: (args) => (args[0]?.text === "list" || args[0]?.text === "show" ? null : args[0]?.text === "drop" || args[0]?.text === "clear" ? "anywhere" : "its folder"),
  submodule: shows("status", "summary"),
  "symbolic-ref": (args) => {
    const { flags, plain } = split(args, ["-m"]);
    return plain.length > 1 || flags.includes("-d") || flags.includes("--delete") ? "its folder" : null;
  },
  tag: (args) => {
    const { flags, plain } = split(args, REF_LIST_VALUES);
    return !plain.length || flags.some((f) => LISTS_REFS.test(f) || f === "-v" || f === "--verify") ? null : "its folder";
  },
  worktree: (args) => {
    const { flags, plain } = split(args, ["--reason", "-b", "-B"]);
    const [action, folder, at] = plain;
    if (action === undefined || action.text === "list") return null;
    if (action.text === "remove" && folder) return { files: [folder] };
    if (action.text !== "add" || !folder) return "its folder";
    // Without --detach it makes a branch: one named as the folder is, or the one it is told when only the remote
    // has that. One that is there already it goes onto, and a commit made in the worktree would go onto it too.
    const has = (test: RegExp) => flags.some((f) => test.test(f));
    return has(/^(-b|-B|--orphan)$/) || !(has(/^(--detach|-f?d)$/) || (at && NO_BRANCH.test(at.text))) ? "its folder" : { files: [folder] };
  },
};
// What git takes for a commit, and never for the name of a branch: a remote's own branch, HEAD, a hash, the commit before one.
const NO_BRANCH = /^((refs\/)?(remotes|tags)\/.+|(origin|upstream)\/.+|HEAD|@|[\da-f]{7,40}|[^@]*[~^]\d*)$/;
const WITH_OUTPUT = new Set(["diff", "log", "show", "whatchanged", "diff-tree", "diff-index", "diff-files", "format-patch"]);

/** Git's own options, before the command, that take the next word. */
export const GIT_VALUED = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"];

// Git's own options, and the command with what it is given.
function parts(all: Args): { own: Args; rest: Args } {
  const at = firstPlain(all, GIT_VALUED);
  return at < 0 ? { own: all, rest: [] } : { own: all.slice(0, at), rest: all.slice(at) };
}

/** A git command line without the work tree it is pointed at: it runs in the folder of the repo, whose index and branches it changes wherever that tree is. */
export function withoutWorkTree(all: Args): Args {
  const { own, rest } = parts(all);
  return [...own.filter((w, i) => !/^--work-tree(=|$)/.test(w.text) && own[i - 1]?.text !== "--work-tree"), ...rest];
}

/** How a refused git command would go through, to follow what it changes; null for one that wouldn't. */
export function gitThatRuns(all: Args): string | null {
  const [command, action] = split(parts(all).rest).plain;
  return command?.text === "worktree" && action?.text === "add" ? "with `--detach`, and into that folder, it goes through" : null;
}

/** What a git command line changes, without `git` itself. */
export function gitChange(all: Args): Change {
  const { own, rest } = parts(all);
  if (own.some((w) => /^(--help|-h|--version|-v)$/.test(w.text))) return null;
  const command = rest[0]?.text;
  if (command === undefined) return null;
  const args = rest.slice(1);
  const { flags, values } = split(args, command === "commit" ? COMMIT_VALUED : ["--output"]);
  if (flags.includes("--help") || flags.includes("-h")) return null;
  if ((command === "am" || command === "rebase") && flags.includes("--show-current-patch")) return null;
  if (HAS_DRY_RUN.has(command) && flags.includes("--dry-run")) return null;
  if (HAS_SHORT_DRY_RUN.has(command) && flags.some((f) => SHORT_DRY_RUN.test(f))) return null;
  const output = WITH_OUTPUT.has(command) ? values.get("--output") : undefined;
  if (output) return { files: [output] };
  if (ALWAYS.has(command)) return "its folder";
  // A command of its own making, which may do anything.
  if (own.some((w, i) => own[i - 1]?.text === "-c" && w.text.toLowerCase().startsWith(`alias.${command.toLowerCase()}=`))) return "anywhere";
  return Object.hasOwn(SOMETIMES, command) ? SOMETIMES[command]!(args) : null;
}
