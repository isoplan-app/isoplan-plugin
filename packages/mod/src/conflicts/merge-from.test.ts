// The version two branches are merged from, found from each side's own commits, is the one in git's merge
// base: over histories made at random. A wrong one could make a conflict look clean, and seldom does, so
// it is looked at by itself here. random-histories.test.ts has the whole comparison.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { CantTell } from "./cant-tell.js";
import { fileHistory, type FileHistory, type Version } from "./file-history.js";
import { ENV, run } from "./fixture.js";
import { historySaid, versionToMergeFrom } from "./merge-from.js";
import { PATH, randomHistories } from "./random-history.js";

// More of them, and others: RANDOM_HISTORIES=10000 RANDOM_SEED=7 pnpm vitest run merge-from
const HISTORIES = Number(process.env.RANDOM_HISTORIES ?? 150);
const SEED = Number(process.env.RANDOM_SEED ?? Date.now() % 1_000_000);
const AT_ONCE = Number(process.env.RANDOM_AT_ONCE ?? 4);

test(`the version two branches are merged from is the one in git's merge base (${HISTORIES} histories at random, seed ${SEED})`, async () => {
  const root = tempRoot();
  const store = path.join(root, "store.git");
  execFileSync("git", ["init", "-q", "--bare", store], { env: ENV, windowsHide: true });
  const { stream, histories } = randomHistories(Array.from({ length: HISTORIES }, (_, n) => SEED + n));
  const marks = path.join(root, "marks");
  execFileSync("git", ["fast-import", "--quiet", "--done", `--export-marks=${marks}`], { cwd: store, env: ENV, windowsHide: true, input: stream, maxBuffer: 1 << 28 });
  const shaOf = new Map(fs.readFileSync(marks, "utf8").trim().split("\n").map((line) => line.split(" ")).map(([mark, sha]) => [Number(mark!.slice(1)), sha!]));
  const ask = async (_: string, args: string[], more?: { input?: string }) => {
    const r = await run(args, { cwd: store, timeoutMs: 60_000, ...more });
    if (r.code !== 0 && !(r.code === 1 && args[0] === "merge-tree")) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };

  const counts: Record<string, number> = {};
  const count = (what: string) => (counts[what] = (counts[what] ?? 0) + 1);
  let next = 0;
  const one = async (n: number) => {
    const tips = histories[n]!.tips.map((mark) => shaOf.get(mark)!);
    const [mine, theirs] = await Promise.all(tips.map((head) => fileHistory({ head, ask }, PATH)));
    const bases = (await ask("", ["merge-base", "--all", ...tips])).trim().split("\n");
    // Git merges several bases into one first.
    const base = bases.length === 1 ? bases[0] : bases.length === 2 ? (await ask("", ["merge-tree", "--write-tree", "--no-messages", ...bases])).split("\n")[0] : null;
    const inBase = base && (await ask("", ["cat-file", "--batch-check=%(objectname)"], { input: `${base}:${PATH}\n` })).trim();
    for (const [here, there] of [[mine!, theirs!], [theirs!, mine!]]) {
      const found = chosen(here!, there!);
      const what = `history of seed ${SEED + n}, merged from ${bases.join(" and ")}`;
      if (typeof found === "string") {
        count(`${bases.length > 1 ? "several merge bases" : inBase?.endsWith("missing") ? "one merge base, without the file" : "one merge base"}: ${found}`);
        continue;
      }
      if (inBase) expect(found.id, what).toBe(inBase);
      count(`${bases.length > 1 ? "several merge bases" : "one merge base"}: found`);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < HISTORIES) await one(next++);
  }));
  console.log(`seed ${SEED}, ${HISTORIES} histories: ${JSON.stringify(counts, Object.keys(counts).sort(), 1)}`);
  expect(counts["one merge base: found"]).toBeGreaterThan(HISTORIES / 2);
}, 3_600_000);

function chosen(here: FileHistory, there: FileHistory): Version | string {
  try {
    return versionToMergeFrom(here, PATH, "a secret", historySaid(there, PATH, "a secret"));
  } catch (err) {
    if (err instanceof CantTell) return err.message;
    throw err;
  }
}
