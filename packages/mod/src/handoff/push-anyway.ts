// The commits a hand-over held back for a possible secret and the person said to push all the same:
// each `<commit>` for the session folder's own repo, or `<repo>=<commit>` for one under it, one per
// held repo. By the full hash, so what is pushed is exactly what was held.

import type { HowItIsCalled } from "./how-it-is-called.js";
import { stop } from "./stop.js";

export function pushAnywayOf(given: readonly string[], called: HowItIsCalled): Record<string, string> {
  const out: Record<string, string> = {};
  for (const value of given) {
    const at = value.lastIndexOf("=");
    const [repo, commit] = at >= 0 ? [value.slice(0, at), value.slice(at + 1)] : [".", value];
    if (!repo || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) stop(called.pushAnywayTakes);
    out[repo] = commit;
  }
  return out;
}
