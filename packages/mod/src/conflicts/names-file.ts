// Whether a path as an agent writes one is a file this computer knows (isoplan-app#490). In a file of its own,
// since Claude Code's hooks module asks it too, and that loads neither Node's modules nor the protocol's schemas.

import { pathKey } from "../data-layer/git.js";

/** Whether `named`, a path as an agent writes one, is the file at `path`: the whole path, or its end. */
export function namesFile(path: string, named: string): boolean {
  const [whole, end] = [pathKey(path), pathKey(named).replace(/^(\.\/)+/, "")];
  return whole === end || (!!end && whole.toLowerCase().endsWith(`/${end.toLowerCase()}`));
}
