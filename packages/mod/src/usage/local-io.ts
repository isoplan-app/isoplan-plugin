// Which paths a count may look at. The files it reads name paths an agent only tried, even in a call
// the person refused, and on Windows a mere look at `\\host\share` makes the computer connect to that
// host and may offer it the person's sign-in. So whatever the counter asks about such a path goes
// through here, where one on another computer is answered as not there, without being touched.

import { normalize, type Stat } from "../data-layer/git.js";
import { nodeIo, type NodeIo } from "../data-layer/io.js";

// Forms that start as a network path does and are this computer's: WSL's folders and `\\?\C:\…`.
const HERE = /^\/\/(?:wsl\.localhost|wsl\$|\?\/[a-z]:)(?:\/|$)/i;

/** Whether `path` names a place on this computer, by its text alone. */
export function isOnThisComputer(path: string): boolean {
  const p = normalize(path);
  return !p.startsWith("//") || HERE.test(p);
}

export type LocalIo = Pick<NodeIo, "stat" | "read" | "realpath" | "isDirSync">;

/** `io` for places on this computer alone. A path goes on as it was checked, normalised, so Windows can't read another host in it. */
export function localIo(io: LocalIo = nodeIo({ run: null })): LocalIo {
  const elsewhere = () => Promise.reject(new Error("not on this computer"));
  return {
    stat: async (p): Promise<Stat | null> => (isOnThisComputer(p) ? io.stat(normalize(p)) : null),
    read: (p, start, end) => (isOnThisComputer(p) ? io.read(normalize(p), start, end) : elsewhere()),
    realpath: (p) => (isOnThisComputer(p) ? io.realpath(normalize(p)) : elsewhere()),
    isDirSync: (p) => isOnThisComputer(p) && io.isDirSync(normalize(p)),
  };
}
