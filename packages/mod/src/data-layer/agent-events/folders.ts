// Which folder a session was in, when. Its repo decides which office the session goes to, and a session
// can be resumed in another: what it said, was named and had subagents do before is of the repo it was in
// then, so no office of the other is told.

import { normalize, pathKey, type Where } from "../git.js";
import type { SessionState } from "./session-state.js";

/** The session itself was in `cwd` at `at`. Only its own events name its folder: a tool call's is the folder that call runs in. */
export function inFolder(state: SessionState, cwd: string, at: number): void {
  // One that comes late, or again, says where it was before.
  if (typeof cwd !== "string" || !cwd || at < state.folderAt) return;
  const folder = normalize(cwd);
  if (state.folder !== null && state.folder !== folder) state.left.push({ folder: state.folder, at });
  state.folder = folder;
  state.folderAt = at;
}

/** Whether the session was in `cwd`'s repo at a time: `home` is where that folder is, null when git can't place it, and then only that folder is meant. */
export async function wasHere(state: SessionState, cwd: string, home: Where | null, resolve: (dir: string) => Promise<Where | null>): Promise<(at: number) => boolean> {
  const here = new Set<string>();
  for (const folder of new Set([...state.left.map((l) => l.folder), ...(state.folder ? [state.folder] : [])])) {
    const isHere = pathKey(folder) === pathKey(normalize(cwd)) || (home && pathKey((await resolve(folder))?.commonDir ?? "") === pathKey(home.commonDir));
    if (isHere) here.add(folder);
  }
  return (at) => {
    const folder = state.left.find((l) => at < l.at)?.folder ?? state.folder;
    return folder === null || here.has(folder);
  };
}
