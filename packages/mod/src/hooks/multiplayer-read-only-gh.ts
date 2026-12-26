// The GitHub commands that change code, or what becomes of a pull request, for the read-only check
// (multiplayer-read-only.ts). Most of them change it on GitHub, whatever folder they run in.

import { filesOrFolder, split, type Args, type Change } from "./multiplayer-read-only-words.js";

const PULL_REQUEST = new Set(["merge", "close", "reopen", "edit", "create", "new", "ready", "review", "lock", "update-branch", "revert"]);
// What these take is no option, whatever it reads like: a title, a body, a file, a folder.
const VALUED = ["-R", "--repo", "-t", "--title", "--subject", "-b", "--body", "-F", "--body-file", "-D", "--dir", "-O", "--output", "-n", "--name", "-p", "--pattern"];

/** What a gh command line changes, without `gh` itself. */
export function ghChange(args: Args): Change {
  const { flags, plain, values } = split(args, VALUED);
  // The files it brings go into the folder it is told, or the one it runs in.
  const downloads = (): Change => {
    const to = values.get("--output") ?? values.get("-O") ?? values.get("--dir") ?? values.get("-D");
    return to?.text === "-" ? null : filesOrFolder(to ? [to] : []);
  };
  if (flags.includes("--help") || (flags.includes("-h") && plain[0]?.text !== "api")) return null;
  const [group, action] = [plain[0]?.text, plain[1]?.text];
  if (group === "co") return "its folder";
  if (action === undefined) return null;
  switch (group) {
    case "pr":
      if (action === "checkout") return "its folder";
      return PULL_REQUEST.has(action) && !flags.includes("--dry-run") ? "anywhere" : null;
    case "repo":
      if (action === "clone") return filesOrFolder(plain.slice(3, 4));
      return action === "view" || action === "list" ? null : "anywhere";
    case "release":
      if (action === "download") return downloads();
      return action === "view" || action === "list" ? null : "anywhere";
    case "issue":
      return action === "develop" && (flags.includes("--checkout") || flags.includes("-c")) ? "its folder" : null;
    case "gist":
      return action === "clone" ? filesOrFolder(plain.slice(3, 4)) : null;
    case "secret":
    case "variable":
      return /^(set|delete|remove)$/.test(action) ? "anywhere" : null;
    case "workflow":
      return /^(run|enable|disable)$/.test(action) ? "anywhere" : null;
    case "run":
      if (action === "download") return downloads();
      return /^(rerun|cancel|delete)$/.test(action) ? "anywhere" : null;
    case "api":
      return apiChange(args.slice(args.indexOf(plain[0]!) + 1));
    default:
      return null;
  }
}

// `gh api` reads, unless it is told another method, or is given fields, which it then posts. Every question to
// GraphQL is posted: one that only asks is told from a mutation by its words.
function apiChange(args: Args): Change {
  const { flags, plain, values } = split(args, ["-X", "--method", "-f", "--raw-field", "-F", "--field", "--input", "-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-p", "--preview"]);
  const glued = args.map((a) => /^-X(\w+)$/.exec(a.text)?.[1]).find(Boolean);
  const method = (values.get("--method") ?? values.get("-X"))?.text ?? glued;
  if (method !== undefined) return /^(GET|HEAD)$/i.test(method) ? null : "anywhere";
  if (!flags.some((f) => /^(-f|-F|--raw-field|--field|--input)/.test(f))) return null;
  const query = plain[0]?.text === "graphql" ? args.find((a) => /^query=/.test(a.text)) : undefined;
  return query && !/^query=\s*[$@`]/.test(query.text) && !/\bmutation\b/.test(query.text) ? null : "anywhere";
}
