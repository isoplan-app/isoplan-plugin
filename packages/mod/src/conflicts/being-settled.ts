// The files whose conflict with another agent is settled through agree_on_conflict (isoplan-app#490), and with
// whom: conflict_resolved isn't the tool to report that one with. A third person's change to the same file is
// another conflict, which the agent settles by itself and reports as it always did.

import { namesFile } from "./names-file.js";

export interface BeingSettled {
  /** Absolute. */
  path: string;
  /** The other side, as people read it: `Sam`, or `your session "Fix the total"`. */
  with: string;
}

const words = (name: string): string[] => name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whether two spellings are one name: `Sam`, `Sam Reed` and `Sam's agent` are. */
function isOneName(a: string, b: string): boolean {
  const [one, other] = [words(a), words(b)];
  const [short, long] = one.length < other.length ? [one, other] : [other, one];
  return short.every((word) => long.includes(word));
}

/** Whether what an agent says it settled, `file` with `with`, is one of these. Not said with whom, it may be. */
export const isBeingSettled = (open: readonly BeingSettled[], { file, with: who }: { file: string; with?: unknown }): boolean => open.some((one) => namesFile(one.path, file) && (typeof who !== "string" || isOneName(one.with, who)));
