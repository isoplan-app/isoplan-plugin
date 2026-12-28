// The repo an edited file is in, for a count that may run long after the edit. The file's nearest
// folder that is still there is placed by git's own files, never by a process per folder or by asking
// the network. A folder that is gone, such as a deleted worktree, is placed by what was remembered of
// it: by an earlier count, or by the runner's checkouts.json (runner/checkouts.ts). A folder on another
// computer is in no repo: it is never looked at (local-io.ts).

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createGit, dirname, join, normalize, pathKey, relativeTo, type Where } from "../data-layer/git.js";
import { projectOf } from "../data-layer/identity.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import type { RealSshHost } from "../data-layer/ssh-host-alias.js";
import { isOnThisComputer, localIo } from "./local-io.js";
import { originUrl } from "./origin-url.js";

/** A repo's project id; `outside` any repo; or `gone`, when the folder is and nothing says what it was. */
export type EditedRepo = { repo: string } | "outside" | "gone";

export interface EditedReposOptions {
  claudeDir: string;
  /** The project id of each repo folder placed before, by its path's key; added to here. */
  remembered: Record<string, string>;
  /** Folders whose files are in no repo, there or gone; by default the temporary ones and Claude Code's own. */
  scratch?: readonly string[];
  sshHost?: RealSshHost;
}

/** Answers for a folder, each looked up once: keep it for one count only, since folders come and go. */
export function createEditedRepos({ claudeDir, remembered, scratch = [os.tmpdir(), "/tmp", "/private/tmp", "/var/tmp", claudeDir], sshHost }: EditedReposOptions): (folder: string) => Promise<EditedRepo> {
  const io = localIo();
  const git = createGit(io);
  const names = cachedRemoteNames(claudeDir);
  const answers = new Map<string, Promise<EditedRepo>>();
  const projects = new Map<string, Promise<string>>();
  let checkouts: Promise<Record<string, string>> | null = null;

  const isDir = async (p: string) => !!(await io.stat(p))?.isDir;

  const projectAt = (where: Where): Promise<string> => {
    const key = pathKey(where.commonDir);
    let project = projects.get(key);
    if (!project) {
      // projectOf asks a runner for the remote: this one answers from the repo's config file.
      const run = async () => {
        const url = originUrl(await io.read(join(where.commonDir, "config")).catch(() => ""));
        return { code: url ? 0 : 2, stdout: url ?? "" };
      };
      project = projectOf(run, where, where.toplevel, os.hostname(), { names, ...(sshHost && { sshHost }) }).then((p) => p.id);
      projects.set(key, project);
    }
    return project;
  };

  async function placed(folder: string): Promise<string | null> {
    const where = await git.resolve(await io.realpath(folder).catch(() => folder));
    if (!where) return null;
    const repo = await projectAt(where);
    remembered[pathKey(where.toplevel)] = repo;
    return repo;
  }

  // What was remembered of the folder, or of the nearest one above it.
  async function rememberedRepo(folder: string): Promise<string | null> {
    const main = await (checkouts ??= readCheckouts(path.join(claudeDir, "isoplan", "runner", "checkouts.json")));
    for (let at = folder; ; at = dirname(at)) {
      const key = pathKey(at);
      if (await isDir(at)) return null; // from here up the folders are still there to be asked
      if (Object.hasOwn(remembered, key)) return remembered[key]!;
      const checkout = Object.hasOwn(main, key) ? main[key]! : null;
      const repo = checkout && (await isDir(checkout)) ? await placed(checkout) : null;
      if (repo) return (remembered[key] = repo);
      if (dirname(at) === at) return null;
    }
  }

  async function look(folder: string): Promise<EditedRepo> {
    if (!isOnThisComputer(folder)) return "outside";
    const there = await isDir(folder);
    if (!there) {
      const repo = await rememberedRepo(folder);
      if (repo) return { repo };
    }
    let at = folder;
    while (!(await isDir(at))) {
      if (dirname(at) === at) break;
      at = dirname(at);
    }
    const repo = await placed(at);
    if (repo) return { repo };
    return there || scratch.some((s) => pathKey(s) === pathKey(folder) || relativeTo(s, folder) !== null) ? "outside" : "gone";
  }

  return (folder) => {
    const key = pathKey(folder);
    let answer = answers.get(key);
    if (!answer) answers.set(key, (answer = look(normalize(folder))));
    return answer;
  };
}

// The runner's folder → main checkout, as checkouts.ts writes it.
async function readCheckouts(file: string): Promise<Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
  } catch {
    return {};
  }
}
