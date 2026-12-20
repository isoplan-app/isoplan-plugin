// A repo typed into the settings menu's Add repo (isoplan-app#514): a git remote URL, as `git remote
// get-url` prints one, or `host/owner/repo`. It becomes a project the way a checkout's remote does
// (data-layer/identity.ts remoteProject), so a repo added by typing is the same project its clones
// report as. Nothing is sent: the admin confirms it in the band before it is added.

import type { Project } from "@isoplan/protocol";
import { remoteProject } from "../data-layer/identity.js";
import type { RemoteNames } from "../data-layer/remote-names.js";
import type { RealSshHost } from "../data-layer/ssh-host-alias.js";

export const NOT_A_REPO_TEXT = "That isn't a repo: type its git remote URL, or host/owner/repo such as github.com/team/app.";

// `host/owner/repo` with no scheme: a host with a dot in it, then a path.
const BARE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^/]/i;

/** The project `typed` names, or why it names none. */
export async function typedRepo(typed: string, options: { names?: RemoteNames | null; sshHost?: RealSshHost } = {}): Promise<{ project: Pick<Project, "id" | "name"> } | { error: string }> {
  const text = typed.trim();
  const remote = BARE.test(text) ? `https://${text}` : text;
  const project = text ? await remoteProject(remote, options) : null;
  // A host, an owner and a repo at least.
  if (!project || project.id.split("/").length < 3) return { error: NOT_A_REPO_TEXT };
  return { project: { id: project.id, name: project.name } };
}
