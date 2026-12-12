// A repo's root commit (isoplan-app#480): the key its files' keys are made with (file-key.ts). With
// several roots (merged histories) the lowest SHA is taken, so every clone picks the same one. A
// shallow clone has no root commit of its own, only the oldest it fetched, which differs from clone
// to clone, so it has none; nor does a repo with no commits, or a machine with no git. Without one,
// the repo's files send no file facts, and the log says why once per repo.

import { pathKey, type Run, type Where } from "./git.js";

/** The root commit of the repo `dir` is in; null when it has none to go by, and whether that is because it is shallow. */
export async function rootCommitOf(run: Run, dir: string): Promise<{ root: string | null; shallow: boolean }> {
  const ask = (argv: string[]) => Promise.resolve(run(["git", ...argv], { cwd: dir })).catch(() => null);
  const shallow = await ask(["rev-parse", "--is-shallow-repository"]);
  if (!shallow || shallow.code !== 0 || shallow.stdout.trim() !== "false") return { root: null, shallow: shallow?.code === 0 && shallow.stdout.trim() === "true" };
  const roots = await ask(["rev-list", "--max-parents=0", "HEAD"]);
  if (!roots || roots.code !== 0) return { root: null, shallow: false };
  const shas = roots.stdout
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[0-9a-f]{40,64}$/.test(s))
    .sort();
  return { root: shas[0] ?? null, shallow: false };
}

export interface RootCommits {
  /** The root commit of `where`'s repo, kept by its common dir; one with none is asked again once older than `maxAgeMs` at `now`. */
  of(where: Where, now: number, maxAgeMs: number): Promise<string | null>;
}

/** Keep one for the life of the data layer. `log` hears once per repo that a shallow clone sends no file facts. */
export function createRootCommits(run: Run | null, log: (text: string) => void): RootCommits {
  const known = new Map<string, { at: number; value: Promise<string | null> }>();
  const said = new Set<string>();
  return {
    of(where, now, maxAgeMs) {
      const key = pathKey(where.commonDir || where.toplevel);
      const hit = known.get(key);
      if (hit && now - hit.at <= maxAgeMs) return hit.value;
      // A root commit never changes: one found is kept, and only a null is asked again.
      if (hit) {
        const again = hit.value.then((root) => root ?? look());
        known.set(key, { at: now, value: again });
        return again;
      }
      const value = look();
      known.set(key, { at: now, value });
      return value;

      async function look(): Promise<string | null> {
        if (!run || !where.commonDir) return null;
        const { root, shallow } = await rootCommitOf(run, where.toplevel).catch(() => ({ root: null, shallow: false }));
        if (shallow && !said.has(key)) {
          said.add(key);
          log(`${where.toplevel} is a shallow clone, which has no root commit to key its files by, so no edits or reads of it are sent`);
        }
        return root;
      }
    },
  };
}

