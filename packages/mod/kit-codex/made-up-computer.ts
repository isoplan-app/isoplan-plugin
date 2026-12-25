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

/** ISOPLAN_KIT_TEMP names another. On a Mac the usual temp folder is too deep for Codex's and Isoplan's sockets, whose paths may have 103 characters. */
const temp = () => fs.realpathSync(process.env.ISOPLAN_KIT_TEMP || (process.platform === "darwin" ? "/tmp" : os.tmpdir()));

/** A proxy that isn't there, for all but this computer itself. */
const OFFLINE = { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };

/** What is of the coding agent, the tests, the network or the terminal they were started in. */
const NOT_ITS_OWN = /^(CLAUDE|CODEX|ORCA|OPENAI|ANTHROPIC|ISOPLAN|VITEST|NODE_|TERM|COLORTERM|LC_TERMINAL|ITERM|TMUX|STY$|ZELLIJ|KITTY|WEZTERM|GHOSTTY|WT_|VSCODE|NO_COLOR|FORCE_COLOR|CLICOLOR|CI$|SSH_(CLIENT|CONNECTION|TTY)$)|_PROXY$/i;
/** The terminal it has instead, which screen.ts stands in for. Without colours Codex draws its prompt another way. */
const TERMINAL = { TERM: "xterm-256color", COLORTERM: "truecolor" };

const CLAUDE = ["claude", "claude.exe", "claude.cmd"];
/** Where Isoplan's app looks for it when PATH has none, outside of the home folder (src/runner/claude-binary.ts). */
const CLAUDE_BESIDE_PATH = ["/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
/**
 * PATH without the person's own Claude Code, which Isoplan's app would run. On Windows a folder that has it
 * is left out. Elsewhere one of links to all else in it, made in `made`, comes in its place, as Homebrew's
 * has Node.js and git too; and where it would be found without PATH, one that does nothing is found first.
 */
function withoutClaude(list: string, made: string): string {
  const folder = (name: string) => {
    fs.mkdirSync(path.join(made, name), { recursive: true });
    return path.join(made, name);
  };
  const folders = list.split(path.delimiter).flatMap((from, i) => {
    if (!CLAUDE.some((name) => fs.existsSync(path.join(from, name)))) return [from];
    if (process.platform === "win32") return [];
    const links = folder(String(i));
    for (const name of fs.readdirSync(from)) if (!CLAUDE.includes(name)) fs.symlinkSync(path.join(from, name), path.join(links, name));
    return [links];
  });
  if (CLAUDE_BESIDE_PATH.some((file) => fs.existsSync(file))) {
    folders.unshift(folder("no-claude"));
    fs.writeFileSync(path.join(folders[0]!, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  }
  return folders.join(path.delimiter);
}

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
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && !NOT_ITS_OWN.test(name)) env[name] = value;
  for (const name of Object.keys(env)) if (name.toUpperCase() === "PATH") env[name] = withoutClaude(env[name]!, path.join(root, "path"));
  Object.assign(env, { HOME: user, USERPROFILE: user, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", ...TERMINAL, ...OFFLINE });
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
