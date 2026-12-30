// A marketplace on the made-up computer with the plugin as it is built, whole, so what Codex makes of
// Claude Code's half of it is tested too, and released as it is, which is what Codex installs of it
// (scripts/codex-release.mjs). Two things differ from the real one: Isoplan's servers are told
// which computer they are on in so many words, and there is no release of the desktop app to fetch.

import fs from "node:fs";
import path from "node:path";
import { FOR_ITS_MAKERS, PLUGIN, RELEASED } from "../../../scripts/codex-release.mjs";
import type { Computer } from "./made-up-computer.js";

const mod = path.dirname(import.meta.dirname);
const repo = path.join(mod, "..", "..");
const LEFT_OUT = [...FOR_ITS_MAKERS, "app-release.json"];
/** Codex's own marketplace file, and Claude Code's. */
const MARKETPLACES = [".agents", ".claude-plugin"];

/** The folder to add to Codex as a marketplace, and the plugin's in it, which isn't released yet. */
export function stagePlugin({ root, env }: Computer): { marketplace: string; plugin: string } {
  const marketplace = path.join(root, "market");
  const plugin = path.join(marketplace, PLUGIN);
  for (const folder of MARKETPLACES) fs.cpSync(path.join(repo, folder), path.join(marketplace, folder), { recursive: true });
  for (const part of fs.readdirSync(mod)) if (!LEFT_OUT.includes(part)) fs.cpSync(path.join(mod, part), path.join(plugin, part), { recursive: true });
  const file = path.join(plugin, "codex", "mcp.json");
  const servers = JSON.parse(fs.readFileSync(file, "utf8")) as { mcpServers: Record<string, Record<string, unknown>> };
  const { HOME, USERPROFILE, CODEX_HOME, CLAUDE_CONFIG_DIR, ISOPLAN_NO_OS_REGISTRATION, GIT_CONFIG_GLOBAL } = env;
  for (const server of Object.values(servers.mcpServers)) server.env = { HOME, USERPROFILE, CODEX_HOME, CLAUDE_CONFIG_DIR, ISOPLAN_NO_OS_REGISTRATION, GIT_CONFIG_GLOBAL };
  fs.writeFileSync(file, JSON.stringify(servers, null, 2));
  return { marketplace, plugin };
}

/** What a release does for Codex: all of the plugin in `marketplace` is copied to where Codex takes it from. */
export function releaseForCodex(marketplace: string): void {
  fs.rmSync(path.join(marketplace, RELEASED), { recursive: true, force: true });
  fs.cpSync(path.join(marketplace, PLUGIN), path.join(marketplace, RELEASED), { recursive: true });
}

/** Has the marketplace as it was before Codex had a file of its own there, until the function it gives back is called. */
export function withoutCodexsOwn(marketplace: string): () => void {
  const [own, aside] = [path.join(marketplace, ".agents"), `${marketplace}-agents`];
  fs.renameSync(own, aside);
  return () => fs.renameSync(aside, own);
}

/**
 * How long GitHub takes to answer git, at the least, as measured with the real marketplace. Codex puts the
 * plugin's folder in place anew once it has fetched the marketplace, and on Windows it can't while Isoplan's
 * server is starting in it: from here that was half of all first starts with an answer at once, and none of
 * them with one like GitHub's.
 */
const GITHUB_MS = 2500;

/** Makes the marketplace a git repo, which Codex takes for the plugin's own on GitHub; its name there. */
export function asGitRepo({ git }: Computer, marketplace: string, answersInMs = GITHUB_MS): string {
  const inIt = (...args: string[]) => git("-C", marketplace, ...args);
  inIt("init", "-q", "-b", "main");
  commitPlugin({ git }, marketplace);
  return onGitHub({ git }, marketplace, "isoplan-app/isoplan-plugin", answersInMs);
}

/** Has `folder`, a git repo beside others of the computer's, answer as github.com/<name>; gives `name` back. */
export function onGitHub({ git }: Pick<Computer, "git">, folder: string, name: string, answersInMs = 0): string {
  const answer = githubScript(folder);
  fs.writeFileSync(answer, `sleep ${answersInMs / 1000}\nexec git-upload-pack '${folder.replaceAll("\\", "/")}'\n`);
  // Codex puts ".git" after the address, which is a second word that the script leaves alone.
  git("config", "--global", "protocol.ext.allow", "always");
  git("config", "--global", `url.ext::sh ${answer.replaceAll("\\", "/").replaceAll(" ", "% ")} .insteadOf`, `https://github.com/${name}`);
  return name;
}

/** What answers for the repo in `folder` that is on GitHub. */
const githubScript = (folder: string) => `${folder}-on-github.sh`;

/** GitHub can't be reached, as on a computer that is offline, until the function it gives back is called. */
export function unreachable(folder: string): () => void {
  const answer = githubScript(folder);
  const text = fs.readFileSync(answer, "utf8");
  fs.writeFileSync(answer, 'echo "fatal: Could not resolve host: github.com" >&2\nexit 128\n');
  return () => fs.writeFileSync(answer, text);
}

/** What is in the marketplace's folder is what its repo has from now on. */
export function commitPlugin({ git }: Pick<Computer, "git">, marketplace: string): void {
  git("-C", marketplace, "add", "-A", "-f");
  git("-C", marketplace, "commit", "-q", "--allow-empty", "-m", "Isoplan");
}
