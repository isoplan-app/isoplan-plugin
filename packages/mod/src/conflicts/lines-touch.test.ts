// Two sides' changes to one version of a file, thousands at random: they touch where git has a conflict,
// and nowhere else, whichever of its ways to compare it uses. A merge of two folders with a file for each
// pair has git merge them all in one go.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { changesBetween, type Changes } from "./changed-lines.js";
import { ENV, git, run } from "./fixture.js";
import { linesHash } from "./hashes.js";
import { linesAt } from "./lines-at-places.js";
import { touch, whereTheyTouch } from "./lines-touch.js";
import { asText, random, randomText, twoSides } from "./random-text.js";

// More of them, and others: RANDOM_CASES=100000 RANDOM_SEED=7 pnpm vitest run lines-touch
const CASES = Number(process.env.RANDOM_CASES ?? 1000);
const SEED = Number(process.env.RANDOM_SEED ?? Date.now() % 1_000_000);
// How many of them are also merged the other way: git does those only one at a time.
const ONE_BY_ONE = Number(process.env.RANDOM_ONE_BY_ONE ?? 40);
const AT_ONCE = 5000;

test(`two changes touch exactly where git can't merge them (${CASES} at random, seed ${SEED})`, async () => {
  const dir = path.join(tempRoot(), "repo");
  fs.mkdirSync(dir);
  git(dir, "init", "-q");
  const counts = { apart: 0, conflict: 0, "the same change in other places": 0 };
  for (let done = 0; done < CASES; done += AT_ONCE) {
    const r = random(SEED + done);
    const cases = Array.from({ length: Math.min(AT_ONCE, CASES - done) }, () => {
      // Git leaves equal ends of longer files out, where it is asked for a diff with no lines around a change.
      const base = randomText(r, r.sometimes(10) ? 250 : 30);
      const [mine, theirs] = twoSides(r, base);
      return { base: asText(base), mine: asText(mine), theirs: asText(theirs) };
    });
    // Every text as a blob, in one go.
    const texts = [...new Set(cases.flatMap((c) => Object.values(c)))];
    const marks = path.join(dir, "marks");
    execFileSync("git", ["fast-import", "--quiet", `--export-marks=${marks}`], { cwd: dir, env: ENV, windowsHide: true, input: texts.map((text, n) => `blob\nmark :${n + 1}\ndata ${Buffer.byteLength(text)}\n${text}\n`).join("") });
    const idOf = new Map(fs.readFileSync(marks, "utf8").trim().split("\n").map((line) => line.split(" ")).map(([mark, id]) => [texts[Number(mark!.slice(1)) - 1]!, id!]));
    const ids = (side: "base" | "mine" | "theirs") => cases.map((c) => idOf.get(c[side])!);
    const inGit = {
      ask: async (_: string, args: string[], more?: { input?: string }) => {
        const said = await run(args, { cwd: dir, timeoutMs: 120_000, ...more });
        if (said.code !== 0) throw new Error(said.stderr);
        return said.stdout;
      },
    };
    const base = ids("base");
    const [mine, theirs] = await Promise.all([ids("mine"), ids("theirs")].map((side) => changesBetween(inGit, side.map((id, n) => [base[n]!, id]))));
    const tree = (side: string[]) => execFileSync("git", ["mktree"], { cwd: dir, env: ENV, windowsHide: true, encoding: "utf8", input: side.map((id, n) => `100644 blob ${id}\t${n}\n`).join("") }).trim();
    const commit = (side: string[], ...parents: string[]) => git(dir, "commit-tree", tree(side), "-m", "x", ...parents.flatMap((p) => ["-p", p]));
    const from = commit(base);
    const sides = [commit(ids("mine"), from), commit(ids("theirs"), from)] as const;
    for (const [way, conflicts, many] of [["histogram", inConflict(dir, ...sides), cases.length], ["myers", inConflictMyers(dir, cases.slice(0, ONE_BY_ONE)), ONE_BY_ONE]] as const) {
      cases.slice(0, many).forEach((c, n) => {
        const held = (changes: Changes) => changes[way].map((place) => ({ ...place, holds: linesHash("a secret", { version: "0".repeat(32), places: [place] }) }));
        const near = whereTheyTouch(held(mine![n]!), held(theirs![n]!));
        const says = near.length ? "touch" : "apart";
        const what = () => `${way}, case ${done + n} of seed ${SEED}: ${JSON.stringify({ ...c, mine: mine![n]![way], theirs: theirs![n]![way] })}`;
        // The rule that may never be broken.
        if (conflicts.has(String(n))) expect(says, what()).toBe("touch");
        else if (says === "touch") {
          // Git finds a conflict there too, and then sees that both sides have the same lines in it.
          for (const place of near) expect(sameThere(c.base, mine![n]![way], theirs![n]![way], place), what()).toBe(true);
          counts["the same change in other places"]++;
        }
        if (conflicts.has(String(n))) counts.conflict++;
        else if (says === "apart") counts.apart++;
      });
    }
  }
  console.log(`seed ${SEED}, ${CASES} cases: ${JSON.stringify(counts)}`);
  expect(Math.min(counts.apart, counts.conflict)).toBeGreaterThan(CASES / 4);
}, 600_000);

/** The files git can't merge, as a merge does it today. */
function inConflict(dir: string, mine: string, theirs: string): Set<string> {
  const r = spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", mine, theirs], { cwd: dir, env: ENV, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28 });
  if (r.status !== 0 && r.status !== 1) throw new Error(r.stderr);
  return new Set(r.stdout.trim().split("\n").slice(1));
}

/** Those it can't merge when it compares them the older way. */
function inConflictMyers(dir: string, cases: readonly { base: string; mine: string; theirs: string }[]): Set<string> {
  const files = ["mine", "base", "theirs"] as const;
  return new Set(cases.flatMap((c, n) => {
    for (const file of files) fs.writeFileSync(path.join(dir, file), c[file]);
    // What `git merge-file` does when it isn't told a way, and before 2.44 it can't be.
    const { status } = spawnSync("git", ["merge-file", "-p", "-q", ...files], { cwd: dir, env: ENV, windowsHide: true });
    if (status === null || status > 127) throw new Error(`git merge-file: ${status}`);
    return status ? [String(n)] : [];
  }));
}

/** Whether both sides have the same lines where the two changes that touch at `place` are. */
function sameThere(base: string, mine: Parameters<typeof linesAt>[1], theirs: Parameters<typeof linesAt>[1], place: { from: number; count: number }): boolean {
  let around = [place];
  for (let n = 0; n < 5; n++) around = linesAt(base, theirs, linesAt(base, mine, around));
  const [a, b] = [mine, theirs].map((changes) => linesAt(base, changes, around));
  return around.length === 1 && touch(around[0]!, place) && JSON.stringify(a) === JSON.stringify(b);
}
