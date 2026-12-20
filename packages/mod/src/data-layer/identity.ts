// Who is reporting and from which project, for the hello (#2, #15).
//
// The person is their Claude account: `oauthAccount.accountUuid` in ~/.claude.json (in
// $CLAUDE_CONFIG_DIR when that is set), the same on each of their machines, named by its
// `displayName` (never the email). Without one (an API key, a gateway) the install's own `userID`,
// so one person on two machines shows as two humans; then git's user.name, as v1 did.
// .credentials.json is never read.

import { projectId, type HelloMessage, type Project } from "@isoplan/protocol";
import type { MaybePromise, Run, Where } from "./git.js";
import { dirname, normalize } from "./git.js";
import type { RemoteNames } from "./remote-names.js";
import { realSshHost, type RealSshHost } from "./ssh-host-alias.js";

export type Account = HelloMessage["account"];

export interface IdentityIo {
  /** The whole file, or null when it is missing or can't be read. */
  readText(path: string): MaybePromise<string | null>;
  run: Run | null;
}

export { claudePaths } from "./claude-paths.js";

/** `claudeJson` is the path of .claude.json (`claudePaths`); git runs in `cwd`. */
export async function accountOf(io: IdentityIo, claudeJson: string, cwd: string): Promise<Account> {
  const config = asObject(parseJson(await io.readText(claudeJson)));
  const oauth = asObject(config.oauthAccount);
  const gitName = async () => {
    const r = io.run ? await Promise.resolve(io.run(["git", "config", "user.name"], { cwd })).catch(() => null) : null;
    return r && r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  };
  if (nonEmpty(oauth.accountUuid)) {
    return { id: `claude:${oauth.accountUuid}`, name: nonEmpty(oauth.displayName) ? oauth.displayName : ((await gitName()) ?? "") };
  }
  const name = await gitName();
  if (nonEmpty(config.userID)) return { id: `claude-install:${config.userID}`, name: name ?? "" };
  return { id: `git:${name ?? "unknown"}`, name: name ?? "" };
}

/**
 * The project the session's folder belongs to: its git remote's, or for a repo with no usable
 * remote, the main checkout's folder on this machine (so every worktree of one repo is one
 * project). A folder git can't place is its own local project. On a file system that ignores case
 * (Windows, macOS) a local project's id is lower-cased, so one folder reached in two spellings is
 * one project, in the hello and in every edit alike. With `names`, a remote naming a GitHub repo by
 * an old name gives the repo's current id (remote-names.ts), so an old clone is the same project.
 * With `strict`, a git that can't say (it fails, or exits other than 0 or 2, git's "no such remote")
 * throws instead of reading as no remote, for callers that must not mistake a hiccup for a local repo.
 * An SSH remote's host is read through ssh's configuration (`sshHost`, ssh-host-alias.ts), so a
 * clone through a `Host` alias is the same project as one through the host it stands for.
 */
export async function projectOf(run: Run | null, where: Where | null, cwd: string, machine: string, { caseless = process.platform === "win32" || process.platform === "darwin", names = null, strict = false, sshHost = realSshHost }: { caseless?: boolean; names?: RemoteNames | null; strict?: boolean; sshHost?: RealSshHost } = {}): Promise<Project> {
  if (run && where) {
    const ran = Promise.resolve(run(["git", "remote", "get-url", "origin"], { cwd: where.toplevel }));
    const r = strict ? await ran : await ran.catch(() => null);
    if (strict && r!.code !== 0 && r!.code !== 2) throw new Error(`git couldn't read the remote of ${where.toplevel} (exit ${r!.code})`);
    const remote = r && r.code === 0 && r.stdout.trim() ? await remoteProject(r.stdout.trim(), { names, sshHost }) : null;
    if (remote) return remote;
  }
  const root = !where ? normalize(cwd) : /\/\.git$/.test(where.commonDir) ? dirname(where.commonDir) : where.toplevel;
  const project = projectId(null, { machine, root });
  return caseless ? { ...project, id: project.id.toLowerCase() } : project;
}

/**
 * The project a git remote URL names, read as a checkout's remote is: its SSH host through ssh's
 * configuration, and with `names` a GitHub repo's current name. Null when it names no repo (a local
 * path, or nothing a remote can be). The settings menu reads a typed repo through it too.
 */
export async function remoteProject(remote: string, { names = null, sshHost = realSshHost }: { names?: RemoteNames | null; sshHost?: RealSshHost } = {}): Promise<Project | null> {
  const project = projectId(await sshHost(remote), { machine: "", root: "" });
  if (project.id.startsWith("local:")) return null;
  return names ? names.current(project) : project;
}

function parseJson(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
