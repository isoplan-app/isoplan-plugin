// The tools that rewrite the code they check or format, for the read-only check (multiplayer-read-only.ts).
// Each checks it too, by its options, and that is let through.

import { filesOrFolder, isOn, split, type Args, type Change, type Split } from "./multiplayer-read-only-words.js";

interface Tool {
  /** Whether it rewrites what it is given. */
  writes(given: Split, args: Args): boolean;
  /** How many of the words that are no options name what it does, before the files. */
  skip?: number;
  valued?: readonly string[];
}

const has = (args: Args, ...flags: string[]) => args.some((a) => flags.includes(a.text));
const first = ({ plain }: Split) => plain[0]?.text;
// What it is given is the code itself, on its input.
const readsInput = ({ plain }: Split) => plain.some((w) => w.text === "-");

const fixes: Tool = { writes: ({ flags }) => flags.includes("--fix"), valued: ["--config", "-c", "--ext", "--format", "-f", "--max-warnings", "--rule"] };
const gofmt: Tool = { writes: (_, args) => has(args, "-w") };

const updates = (...flags: string[]): Tool => ({ writes: (given) => isOn(given, ...flags), skip: Infinity });

const TOOLS: Record<string, Tool> = {
  // The tests' stored results.
  vitest: updates("-u", "--update"),
  jest: updates("-u", "--updateSnapshot"),
  prettier: { writes: ({ flags }) => flags.includes("--write") || flags.includes("-w"), valued: ["--config", "--ignore-path", "--parser", "--log-level", "--plugin"] },
  eslint: fixes,
  stylelint: fixes,
  oxlint: fixes,
  biome: { writes: ({ flags }) => flags.some((f) => /^--(write|fix|apply|apply-unsafe)$/.test(f)), skip: 1, valued: ["--config-path"] },
  gofmt,
  goimports: gofmt,
  go: { writes: (given, args) => (first(given) === "fmt" && !has(args, "-n")) || first(given) === "get" || (first(given) === "mod" && given.plain[1]?.text === "tidy" && !has(args, "-diff")), skip: Infinity },
  rustfmt: { writes: (given) => given.plain.length > 0 && !given.flags.includes("--check") && given.values.get("--emit")?.text !== "stdout", valued: ["--edition", "--config", "--config-path", "--emit"] },
  cargo: {
    // Its options may come after `--`, for the tool behind it.
    writes: ({ plain }, args) => {
      const command = plain.find((w) => !w.text.startsWith("+"))?.text;
      if (command === "fmt") return !has(args, "--check");
      if (command === "clippy") return has(args, "--fix");
      return /^(fix|add|remove|rm|update)$/.test(command ?? "") && !has(args, "--dry-run");
    },
    skip: Infinity,
  },
  black: { writes: (given) => given.plain.length > 0 && !readsInput(given) && !given.flags.some((f) => /^(--check|--diff|-c|--code)$/.test(f)), valued: ["-c", "--code", "-l", "--line-length", "-t", "--target-version", "--config", "--include", "--exclude", "--extend-exclude", "--force-exclude", "-W", "--workers"] },
  isort: { writes: (given) => given.plain.length > 0 && !readsInput(given) && !given.flags.some((f) => /^(-c|--check|--check-only|--diff|-d|--show-files|--show-config)$/.test(f)), valued: ["--profile", "--settings-path", "--sp", "-l", "--line-length"] },
  ruff: {
    writes: (given) => {
      const { flags } = given;
      if (flags.includes("--diff") || readsInput(given)) return false;
      return first(given) === "format" ? !flags.includes("--check") : flags.includes("--fix") || flags.includes("--fix-only");
    },
    skip: 1,
    valued: ["--config", "--select", "--ignore", "--output-format", "--line-length", "--target-version"],
  },
  dotnet: { writes: (given) => first(given) === "format" && !given.flags.includes("--verify-no-changes"), skip: Infinity },
  "php-cs-fixer": { writes: (given) => /^(fix|f)$/.test(first(given) ?? "") && !given.flags.includes("--dry-run"), skip: 1, valued: ["--config", "--rules"] },
  rubocop: { writes: ({ flags }) => flags.some((f) => /^(-a|-A|-x|--autocorrect|--autocorrect-all|--auto-correct|--auto-correct-all|--fix-layout)$/.test(f)), valued: ["--only", "--except", "-c", "--config", "-f", "--format"] },
  deno: { writes: (given) => first(given) === "fmt" && !given.flags.includes("--check") && !readsInput(given), skip: 1, valued: ["-c", "--config", "--ext", "--ignore"] },
  terraform: { writes: (given) => first(given) === "fmt" && !isOn(given, "-check") && given.values.get("-write")?.text !== "false" && !readsInput(given), skip: 1 },
  dart: { writes: (given) => first(given) === "format" && !/^(none|show|json)$/.test((given.values.get("--output") ?? given.values.get("-o"))?.text ?? ""), skip: 1, valued: ["-o", "--output", "-l", "--line-length"] },
  shfmt: { writes: ({ flags }) => flags.includes("-w") || flags.includes("--write"), valued: ["-i", "--indent", "-ln", "--language-dialect"] },
  "golangci-lint": { writes: (given) => first(given) === "run" && isOn(given, "--fix"), skip: Infinity },
  autopep8: { writes: ({ flags }) => flags.some((f) => /^(-[arv]*i[arv]*|--in-place)$/.test(f)), valued: ["-j", "--jobs", "-p", "--max-line-length", "--select", "--ignore", "--exclude", "--indent-size"] },
  "clang-format": { writes: (_, args) => has(args, "-i", "--i") },
};

export const isCodeTool = (name: string) => Object.hasOwn(TOOLS, name);

/** What one of these tools rewrites; null for any other command. */
export function codeToolChange(name: string, args: Args): Change {
  if (!isCodeTool(name)) return null;
  const { writes, skip = 0, valued } = TOOLS[name]!;
  const given = split(args, valued);
  return writes(given, args) ? filesOrFolder(given.plain.slice(skip)) : null;
}
