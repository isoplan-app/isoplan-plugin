// Which repo each changed file is in. Codex records the remote of the session's own folder, so a file under that folder
// is placed even when it is gone. Any other file is placed as Claude Code's are (edited-repos.ts).

import { dirname, relativeTo } from "../../data-layer/git.js";
import { remoteProject } from "../../data-layer/identity.js";
import { cachedRemoteNames } from "../../data-layer/remote-names.js";
import { createEditedRepos, type EditedRepo, type EditedReposOptions } from "../edited-repos.js";

/** Answers for a file changed by a session in `cwd`, whose repo has `remote`. Keep it for one count only. */
export type RepoOfEdit = (file: string, session: { cwd: string | null; remote: string | null }) => Promise<EditedRepo>;

export function repoOfEdits(options: EditedReposOptions): RepoOfEdit {
  const names = cachedRemoteNames(options.claudeDir);
  const repoOf = createEditedRepos(options);
  const byRemote = new Map<string, Promise<string | null>>();
  const idOf = (remote: string) => {
    let id = byRemote.get(remote);
    if (!id) byRemote.set(remote, (id = remoteProject(remote, { names, ...(options.sshHost && { sshHost: options.sshHost }) }).then((project) => project?.id ?? null)));
    return id;
  };
  return async (file, { cwd, remote }) => {
    const repo = remote && cwd && relativeTo(cwd, file) !== null ? await idOf(remote) : null;
    return repo ? { repo } : repoOf(dirname(file));
  };
}
