// The files of a session that were compared with another's (isoplan-app#490), as they were when they were
// read. What was found holds for that. A formatter may run after an agent's edit, an edit may be approved
// late, a person may change the file by hand: no office hears of those, so it is looked at on each pass
// over the session, and the office is told once that a file has changed since.

import type { About } from "./telling.js";
import { fileAsItIs, isTheSame, type FileAsItWas } from "./written.js";

/** About as long as an office counts an edit as recent: it compares nothing after that. */
const LOOK_FOR_MS = 30 * 60 * 1000;

export interface AsCompared {
  /** The file was `asRead` when the two were compared; null: it wasn't there. */
  read(about: About, path: string, asRead: FileAsItWas | null): void;
  /** The two agents see to it from here: what the file holds is asked in other ways. */
  forget(id: string): void;
  /** Says of each conflict whose file has changed since, once: until `say` could. `underWay`: the two agents are at it, so it waits until that is over. */
  look(underWay: (id: string) => boolean, say: (about: About) => boolean): void;
}

export function createAsCompared(now = Date.now): AsCompared {
  const files = new Map<string, About & { path: string; asRead: FileAsItWas | null; at: number }>();
  return {
    read: ({ server, id }, path, asRead) => void files.set(id, { server, id, path, asRead, at: now() }),
    forget: (id) => void files.delete(id),
    look(underWay, say) {
      for (const [id, { server, path, asRead, at }] of files) {
        if (underWay(id)) continue;
        if (now() - at >= LOOK_FOR_MS || (!isTheSame(fileAsItIs(path), asRead) && say({ server, id }))) files.delete(id);
      }
    },
  };
}
