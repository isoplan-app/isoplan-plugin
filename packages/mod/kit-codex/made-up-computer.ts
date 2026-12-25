// The folders of a made-up computer, for one test: a home folder with nothing of the person's in it, a
// Codex home, Isoplan's own folder and a checkout of the stand-in office's repo. Nothing started for a
// test sees the person's own `~/.codex` or `~/.claude`, or is told of the coding agent the tests were
// started from. Nor does it reach the internet: Codex would fetch its list of plugins, and go on with that
// after it was closed.
//
// One folder can't be kept from it on Windows, where Codex asks the system for the home folder and not HOME
// or USERPROFILE: it reads the names and descriptions of the skills in the person's own `~/.agents/skills`,
// and gives them to the stand-in model. So a test that looks for a word in all the model was sent has to look
// for one that no skill would have.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface Computer {
  root: string;
  /** CODEX_HOME. */
  codexHome: string;
  /** CLAUDE_CONFIG_DIR, where Isoplan keeps what is this computer's. */
  claudeDir: string;
  /** A checkout of github.com/team/app, on the branch voucher-fix. */
  repo: string;
  env: Record<string, string>;
  git(...args: string[]): string;
}

/** On a Mac the usual temp folder is too deep for Codex's and Isoplan's sockets, whose paths may have 103 characters. */
const temp = () => fs.realpathSync(process.platform === "darwin" ? "/tmp" : os.tmpdir());

/** A proxy that isn't there, for all but this computer itself. */
const OFFLINE = { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };

/** PATH without the folders that have the person's own Claude Code: Isoplan's app would run it. */
const withoutClaude = (list: string) =>
  list
    .split(path.delimiter)
    .filter((folder) => !["claude", "claude.exe", "claude.cmd"].some((name) => fs.existsSync(path.join(folder, name))))
    .join(path.delimiter);

/** `codexFolder` is what CODEX_HOME is called. */
export function makeComputer({ codexFolder = "cx" }: { codexFolder?: string } = {}): Computer {
  const root = fs.mkdtempSync(path.join(temp(), "ik-"));
  const folder = (name: string) => {
    const made = path.join(root, name);
    fs.mkdirSync(made, { recursive: true });
    return made;
  };
  const user = folder("u");
  const [codexHome, claudeDir, repo] = [folder(codexFolder), folder("cl"), folder("app")];
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && !/^(CLAUDE|CODEX|ORCA|OPENAI|ANTHROPIC|ISOPLAN|VITEST|NODE_)|_PROXY$/i.test(name)) env[name] = value;
  for (const name of Object.keys(env)) if (name.toUpperCase() === "PATH") env[name] = withoutClaude(env[name]!);
  Object.assign(env, { HOME: user, USERPROFILE: user, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", ...OFFLINE });
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL!, "[user]\n\tname = Sam\n\temail = sam@example.com\n[core]\n\tautocrlf = false\n[protocol \"https\"]\n\tallow = never\n");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, windowsHide: true, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "voucher-fix");
  git("remote", "add", "origin", "https://github.com/team/app.git");
  fs.writeFileSync(path.join(repo, "cart.ts"), "export const total = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  fs.mkdirSync(path.join(claudeDir, "isoplan"));
  return { root, codexHome, claudeDir, repo, env, git };
}
