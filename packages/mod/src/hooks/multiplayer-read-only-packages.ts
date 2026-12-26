// The package managers' commands that change the folder they run in: its package files, its lockfile and what
// is installed in it, for the read-only check (multiplayer-read-only.ts). An install that keeps to the lockfile is
// let through: a fresh copy of the repo can't run its tests without one, and it changes nothing git tracks. So is a
// script of the project's, since what it does can't be told and an agent has to run the tests, but for one that is
// given `--fix` or `--write`, or a test script told to store its results anew.

import { filesOrFolder, firstPlain, isOn, split, type Args, type Change } from "./multiplayer-read-only-words.js";

const words = (text: string) => text.split(" ");

type JsManager = "npm" | "pnpm" | "yarn" | "bun";
const JS_INSTALLS = words("install i ci clean-install add a");
const JS_CHANGES = words("remove rm uninstall un unlink update up upgrade upgrade-interactive dedupe link ln version publish init");
// Beside those, each manager's own, and npm's other names for its own.
const JS_OWN: Record<JsManager, { installs: readonly string[]; changes: readonly string[] }> = {
  npm: { installs: words("in ins inst insta instal isnt isnta isntal isntall it install-test ic install-clean isntall-clean cit install-ci-test clean-install-test sit"), changes: words("r udpate ddp rb rebuild innit create prune shrinkwrap") },
  pnpm: { installs: words("it install-test"), changes: words("rb rebuild create prune import patch patch-commit patch-remove") },
  yarn: { installs: [], changes: words("create patch patch-commit") },
  bun: { installs: [], changes: words("create patch") },
};
// Those told by their second word.
const JS_SECOND: Partial<Record<JsManager, Record<string, RegExp>>> = {
  npm: { pkg: /^(set|delete|fix)$/ },
  pnpm: { pkg: /^(set|delete|fix)$/ },
  yarn: { set: /./, global: /^(add|remove|upgrade)$/, workspaces: /^focus$/ },
};
const JS_SCRIPTS = new Set(["run", "run-script", "test", "t"]);
const JS_VALUED = ["--prefix", "-C", "--dir", "--cwd", "--filter", "-F", "--workspace", "--registry", "--loglevel", "--reporter", "--cache", "--config", "--store-dir", "--cache-folder", "--modules-folder", "--network-timeout", "--network-concurrency", "--node-linker", "--child-concurrency", "--package-import-method", "--virtual-store-dir", "--lockfile-dir", "--fetch-retries", "--fetch-timeout", "--mutex", "--backend"];

/** A JavaScript package manager's own options that take the next word. `-w` names a workspace for npm alone. */
export const valuedOf = (name: string) => (name === "npm" ? [...JS_VALUED, "-w"] : JS_VALUED);

export const isJsManager = (name: string): name is JsManager => Object.hasOwn(JS_OWN, name);
/** Whether a word after pnpm, yarn or bun is a command of theirs this knows, and not a script or a tool of the project's. */
export const isJsCommand = (word: string) => JS_INSTALLS.includes(word) || JS_CHANGES.includes(word) || JS_SCRIPTS.has(word);

interface Manager {
  installs: readonly string[];
  changes: readonly string[];
  valued?: readonly string[];
  /** The install that keeps to the lockfile, as a refusal names it. */
  runs?: string;
  /** Whether a command is that install, by its first word and the rest. */
  keeps?(command: string, rest: Args): boolean;
  /** Which of a command's words, after its first, names the folder it makes. */
  folder?: Record<string, number>;
}
const PIP_VALUED = words("-t --target -r --requirement -c --constraint -i --index-url --extra-index-url -f --find-links --prefix --root --cache-dir --timeout --retries --proxy --trusted-host --platform --python-version --no-binary --only-binary --log --python -p --progress-bar --upgrade-strategy --config-settings -C --report --src --cert --client-cert --exists-action --keyring-provider --use-feature --implementation --abi");
const pip = (runs: string): Manager => ({
  installs: ["install", "sync"],
  changes: ["uninstall"],
  valued: PIP_VALUED,
  runs,
  keeps: (command, rest) => {
    const { flags, plain } = split(rest, PIP_VALUED);
    return command === "install" && !plain.length && flags.some((f) => /^(-r.*|--requirement)$/.test(f)) && !flags.some((f) => /^(-e.*|--editable|-t|--target|--prefix|--root)$/.test(f));
  },
});
const only = (name: string) => (command: string) => command === name;
const PIP = pip("pip install -r <file>");
const UV_PIP = pip("uv pip install -r <file>");

const OTHERS: Record<string, Manager> = {
  pip: PIP,
  pipenv: { installs: words("install sync"), changes: words("uninstall update upgrade lock") },
  poetry: { installs: words("add install sync"), changes: words("remove lock update init"), valued: words("-C --directory -P --project"), runs: "poetry install", keeps: only("install") },
  uv: { installs: words("add install sync"), changes: words("remove lock init"), valued: words("--directory --project -p --python"), runs: "uv sync --frozen", keeps: (command, rest) => command === "sync" && isOn(split(rest), "--frozen", "--locked"), folder: { init: 0 } },
  composer: { installs: words("install i require add"), changes: words("update u upgrade remove create-project"), valued: words("-d --working-dir"), runs: "composer install", keeps: (command) => command === "install" || command === "i", folder: { "create-project": 1 } },
  bundle: { installs: words("install add"), changes: words("update require remove lock"), runs: "bundle install", keeps: only("install") },
  dotnet: { installs: ["add"], changes: ["remove"] },
  deno: { installs: ["add"], changes: ["remove"] },
  corepack: { installs: [], changes: words("use up") },
};

const JS_RUNS: Record<JsManager, string> = { npm: "npm ci", pnpm: "pnpm install --frozen-lockfile", yarn: "yarn install --frozen-lockfile", bun: "bun install --frozen-lockfile" };

// Whether a JavaScript package manager's install is told to keep to the lockfile. Yarn's newer versions have another name for it.
function jsKeeps(name: JsManager, command: string, rest: Args): boolean {
  if (name === "npm") return /^(ci|ic|clean-install|install-clean)$/.test(command);
  const given = split(rest, valuedOf(name));
  return (command === "install" || command === "i") && !given.plain.length && !isOn(given, "--lockfile-only", "--fix-lockfile") && isOn(given, "--frozen-lockfile", ...(name === "yarn" ? ["--immutable"] : []));
}

const asks = (args: Args) => args.some((a) => a.text === "-v" || a.text === "-h");

function jsChange(name: JsManager, args: Args): Change {
  const at = firstPlain(args, valuedOf(name));
  // Yarn alone installs.
  if (at < 0) return name === "yarn" && !asks(args) && !jsKeeps(name, "install", args) ? "its folder" : null;
  const command = args[at]!.text;
  const rest = args.slice(at + 1);
  const own = JS_OWN[name];
  if (command === "audit") return rest.some((a) => a.text === "fix" || a.text === "--fix") ? "its folder" : null;
  // It has no dry run, whatever it is given.
  if (command === "version") return split(rest).plain.length ? "its folder" : null;
  if ([...JS_INSTALLS, ...JS_CHANGES, ...own.installs, ...own.changes].includes(command)) return rest.some((a) => a.text === "--dry-run") || jsKeeps(name, command, rest) ? null : "its folder";
  if (JS_SECOND[name]?.[command]?.test(split(rest).plain[0]?.text ?? "")) return "its folder";
  if (name === "npm" && !JS_SCRIPTS.has(command)) return null;
  const script = command === "run" || command === "run-script" ? (split(rest).plain[0]?.text ?? "") : command;
  const stores = script === "t" || script.includes("test");
  return rest.some((a) => a.text === "--fix" || a.text === "--write" || (stores && /^(-u|--update|--updateSnapshot)$/.test(a.text))) ? "its folder" : null;
}

const managerOf = (name: string): Manager | null => (/^pip[\d.]*$/.test(name) ? PIP : Object.hasOwn(OTHERS, name) ? OTHERS[name]! : null);

// Another manager by its name, what it is told, and the rest; uv has pip's commands too.
function otherManager(name: string, args: Args): { manager: Manager; command: string | undefined; rest: Args } | null {
  const manager = managerOf(name);
  if (!manager) return null;
  const at = firstPlain(args, manager.valued);
  if (name === "uv" && args[at]?.text === "pip") return { manager: UV_PIP, command: args[at + 1]?.text, rest: args.slice(at + 2) };
  return { manager, command: args[at]?.text, rest: args.slice(at < 0 ? 0 : at + 1) };
}

/** A package manager's own options before its command that take the next word; null for any other program. */
export function ownValued(name: string): readonly string[] | null {
  if (isJsManager(name)) return valuedOf(name);
  const manager = managerOf(name);
  return manager && (manager.valued ?? []);
}

/** Whose Python a command's pip is: `inTemporary` when that is a virtual environment in a temporary folder. */
export type PipOf = { inTemporary: boolean };

/** What a package manager's command changes; null for any other command. */
export function packageChange(name: string, args: Args, { inTemporary }: PipOf): Change {
  if (isJsManager(name)) return jsChange(name, args);
  const other = otherManager(name, args);
  if (!other) return null;
  const { manager, rest } = other;
  const isPip = manager === PIP || manager === UV_PIP;
  // Bundler alone installs.
  const command = other.command ?? (name === "bundle" && !asks(args) ? "install" : undefined);
  if (command === undefined || rest.some((a) => a.text === "--dry-run" || a.text === "--check")) return null;
  // It says which version the project is, and changes that when it is given one.
  if ((name === "poetry" || name === "uv") && command === "version") return split(rest).plain.length ? "its folder" : null;
  if (![...manager.installs, ...manager.changes].includes(command) || manager.keeps?.(command, rest)) return null;
  const { plain, values } = split(rest, manager.valued);
  const into = isPip ? (values.get("-t") ?? values.get("--target")) : plain[manager.folder?.[command] ?? -1];
  if (into) return { files: [into] };
  return isPip && inTemporary ? null : "its folder";
}

/** The install that is let through in place of this one; null for a command that is no install, or whose manager has none. */
export function installThatRuns(name: string, args: Args): string | null {
  if (isJsManager(name)) {
    const at = firstPlain(args, valuedOf(name));
    const command = at < 0 ? "install" : args[at]!.text;
    return [...JS_INSTALLS, ...JS_OWN[name].installs].includes(command) || (name === "yarn" && command === "global") ? JS_RUNS[name] : null;
  }
  const other = otherManager(name, args);
  return other && other.manager.installs.includes(other.command ?? "install") ? (other.manager.runs ?? null) : null;
}
