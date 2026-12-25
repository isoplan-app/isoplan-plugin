// The repos a made-up computer shares with Kim, on another one: real git remotes, bare repos in the
// test's own folder, which git reaches by their usual ssh address through a stand-in for ssh. So what is
// tested is git's own fetches and pushes over ssh, and whatever talks to a remote where it mustn't fails.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Computer } from "./made-up-computer.js";

export interface SharedRepo {
  /** Its address, as both computers have it. */
  remote: string;
  /** Kim's clone. */
  kims: string;
  /** Runs git in Kim's clone. */
  kim(...args: string[]): string;
  /** Runs git in the bare repo behind the address: what was pushed. */
  shared(...args: string[]): string;
  /** Kim changes `file` on the branch `branch` and pushes it: the commit. */
  push(branch: string, file: string, text: string): string;
}

const forward = (file: string) => file.replaceAll("\\", "/");

// ssh is run as `<ssh> git@github.com "git-upload-pack 'team/app.git'"`: the program runs here instead.
const SSH = `const { spawnSync } = require("node:child_process");
const [, program, repo] = /^git-([a-z-]+) '\\/?([\\w./-]+)'$/.exec(process.argv.at(-1)) ?? [];
if (!program) process.exit(255);
process.exit(spawnSync("git", [program, require("node:path").join(__dirname, repo)], { stdio: "inherit", windowsHide: true }).status ?? 255);
`;

/** Shares the repo in `folder`, whose branch `voucher-fix` was cut from its `main`, as github.com/team/<name>; made there first when none is. */
export function shareRepo({ root, env }: Computer, folder: string, name: string): SharedRepo {
  const remotes = path.join(root, "remotes");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, windowsHide: true, encoding: "utf8" }).trim();
  if (!fs.existsSync(remotes)) {
    fs.mkdirSync(remotes);
    fs.writeFileSync(path.join(remotes, "ssh.cjs"), SSH);
    const settings = env.GIT_CONFIG_GLOBAL!;
    git(root, "config", "--file", settings, "core.sshCommand", `"${forward(process.execPath)}" "${forward(path.join(remotes, "ssh.cjs"))}"`);
    git(root, "config", "--file", settings, "ssh.variant", "simple");
    // Codex gives Isoplan's server few of the person's variables, so its git reads the home folder's.
    fs.copyFileSync(settings, path.join(env.HOME!, ".gitconfig"));
  }
  const bare = path.join(remotes, "team", `${name}.git`);
  const remote = `git@github.com:team/${name}.git`;
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  if (fs.existsSync(folder)) git(folder, "remote", "set-url", "origin", remote);
  else {
    git(root, "init", "-q", "-b", "voucher-fix", folder);
    git(folder, "remote", "add", "origin", remote);
    fs.writeFileSync(path.join(folder, "server.ts"), "export const port = 80;\n");
    git(folder, "add", ".");
    git(folder, "commit", "-q", "-m", "first");
  }
  git(folder, "push", "-q", "origin", "voucher-fix:main", "voucher-fix");
  git(folder, "fetch", "-q", "origin");
  const kims = path.join(root, "kim", name);
  git(root, "clone", "-q", remote, kims);
  const kim = (...args: string[]) => git(kims, "-c", "user.name=Kim", "-c", "user.email=kim@example.com", ...args);
  return {
    remote,
    kims,
    kim,
    shared: (...args) => git(bare, ...args),
    push(branch, file, text) {
      kim("switch", "-q", "-C", branch, "origin/main");
      fs.writeFileSync(path.join(kims, file), text);
      kim("add", ".");
      kim("commit", "-q", "-m", `Kim's change to ${file}`);
      kim("push", "-q", "origin", branch);
      return kim("rev-parse", "HEAD");
    },
  };
}
