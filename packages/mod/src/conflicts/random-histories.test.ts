// The rule that matters most (isoplan-app#490): two changes are never called `clean` or `same` when git
// would have a conflict. Two clones with a history made at random, each with changes not committed, are
// compared as two apps do it. Then both commit, and git merges the two.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { ConflictLines } from "@isoplan/protocol";
import { tempRoot } from "../data-layer/fixture.js";
import { changesBetween } from "./changed-lines.js";
import { cloneAt, comparisons, ENV, EXCHANGE, run, type Clone } from "./fixture.js";
import { secretInExchange, versionHash } from "./hashes.js";
import { withLinesAt } from "./lines-at-places.js";
import { gapsOf, touch } from "./lines-touch.js";
import { edited, PATH, randomHistories } from "./random-history.js";
import { random, type Random, type RandomText } from "./random-text.js";

// More of them, and others: RANDOM_HISTORIES=3000 RANDOM_SEED=7 pnpm vitest run random-histories
const HISTORIES = Number(process.env.RANDOM_HISTORIES ?? 24);
const SEED = Number(process.env.RANDOM_SEED ?? Date.now() % 1_000_000);
const AT_ONCE = Number(process.env.RANDOM_AT_ONCE ?? 4);

test("over histories made at random, never clean or the same when git has a conflict", async () => {
  console.log(`${HISTORIES} histories, seed ${SEED}`);
  const root = tempRoot();
  const store = path.join(root, "store.git");
  const inStore = (args: string[], input?: string | Buffer) => execFileSync("git", args, { cwd: store, env: ENV, encoding: "utf8", windowsHide: true, input, maxBuffer: 1 << 28 });
  execFileSync("git", ["init", "-q", "--bare", store], { env: ENV, windowsHide: true });
  const seeds = Array.from({ length: HISTORIES }, (_, n) => SEED + n);
  const { stream, histories } = randomHistories(seeds);
  const marks = path.join(root, "marks");
  inStore(["fast-import", "--quiet", "--done", `--export-marks=${marks}`], stream);
  const shaOf = new Map(fs.readFileSync(marks, "utf8").trim().split("\n").map((line) => line.split(" ")).map(([mark, sha]) => [Number(mark!.slice(1)), sha!]));

  const counts: Record<string, number> = {};
  const count = (what: string) => (counts[what] = (counts[what] ?? 0) + 1);
  let next = 0;
  const one = async (n: number) => {
    const { main, tips } = histories[n]!;
    const r = random(seeds[n]! ^ 0x5eed);
    const what = `history of seed ${seeds[n]}`;
    const settings = () => ({ "core.autocrlf": r.one(["false", "false", "true", "input"]) });
    const sides = tips.map((tip, side) => checkedOut(path.join(root, `${n}-${side}`), store, shaOf.get(tip)!, shaOf.get(main)!, settings()));
    for (const side of sides) await git(side.dir, ["reset", "-q", "--hard"]);
    uncommitted(r, sides);

    // What each app says, before anything is committed.
    const app = comparisons();
    const [later, other] = r.sometimes(50) ? [sides[0]!, sides[1]!] : [sides[1]!, sides[0]!];
    const said = await app.numbers(later.file, null);
    const compared = said.result === "numbers" ? await app.compare(other.file, said.numbers, null) : said;

    const truth = await merged(sides, store);
    if (truth === "conflict") expect(compared.result, `${what}: ${JSON.stringify(compared)}`).not.toMatch(/^(clean|same)$/);
    count(`git ${truth}: ${compared.result}${compared.result === "cannot-tell" ? ` (${compared.why.replace(/\d+/g, "n")})` : ""}`);
    if (compared.result === "touches") {
      const marked = await app.marked(later.file, compared.lines, "theirs");
      count(marked.result === "marked" ? (marked.blocks.length ? "touches, with a marked block" : "touches, and git merges the lines given") : `marked: ${marked.why}`);
      const agreed = await agreeing(app, store, compared.lines, later, other);
      if (agreed) {
        const both = agreed.later && agreed.other ? "both have the same lines" : "agreed, but told apart";
        const again = await app.numbers(later.file, null);
        const after = again.result === "numbers" ? await app.compare(other.file, again.numbers, null) : again;
        const then = await merged(sides, store);
        if (then === "conflict") expect(after.result, `${what}, after agreeing`).not.toMatch(/^(clean|same)$/);
        count(`${both}: git ${then}, ${after.result}`);
      }
    }
    for (const side of sides) fs.rmSync(side.dir, { recursive: true, force: true });
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < HISTORIES) await one(next++);
  }));
  console.log(JSON.stringify(counts, Object.keys(counts).sort(), 1));
  // It compares nothing when every answer is that it can't tell.
  expect((counts["git clean: clean"] ?? 0) + (counts["git conflict: touches"] ?? 0)).toBeGreaterThan(HISTORIES / 4);
}, 3_600_000);

/** Git in a folder, without holding up the others. */
function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  return new Promise((done, failed) => {
    const child = spawn("git", args, { cwd, env: { ...ENV, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    child.on("error", failed);
    // merge-tree says a conflict with 1.
    child.on("close", (code) => (code === 0 || (code === 1 && args[0] === "merge-tree") ? done(`${code}\n${out}`) : failed(new Error(`git ${args.join(" ")}: ${err}`))));
  });
}

/** A checkout of `head` made by hand, with the store's objects behind it: git would take five commands. */
function checkedOut(dir: string, store: string, head: string, main: string, settings: Record<string, string>): Clone {
  const repo = path.join(dir, ".git");
  for (const folder of ["objects/info", "refs/heads"]) fs.mkdirSync(path.join(repo, folder), { recursive: true });
  fs.writeFileSync(path.join(repo, "objects/info/alternates"), `${path.join(store, "objects").replaceAll("\\", "/")}\n`);
  fs.writeFileSync(path.join(repo, "HEAD"), "ref: refs/heads/work\n");
  fs.writeFileSync(path.join(repo, "refs/heads/work"), `${head}\n`);
  fs.writeFileSync(path.join(repo, "packed-refs"), `${main} refs/remotes/origin/main\n`);
  fs.writeFileSync(path.join(repo, "config"), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n${Object.entries(settings).map(([key, value]) => `\t${key.replace("core.", "")} = ${value}\n`).join("")}`);
  return cloneAt(dir);
}

const asLines = (text: string): RandomText => ({ lines: text.replace(/\r?\n$/, "").split(/\r?\n/), ended: /\n$/.test(text) || !text });

/** Changes both files, or one, or neither, often close to each other, as an editor on that computer writes them. */
function uncommitted(r: Random, sides: readonly Clone[]): void {
  const texts = sides.map((side) => (fs.existsSync(side.file) ? side.read() : null));
  const near = r.under(30);
  // Both the same, to begin with, though they may come from other commits.
  if (r.sometimes(12) && texts[0] !== null) texts[1] = texts[0]!;
  const both = r.sometimes(20) ? r.under(1e9) : null;
  sides.forEach((side, n) => {
    const text = texts[n];
    if (text === null || text === undefined) return;
    const crlf = text.includes("\r\n");
    let now = asLines(text);
    if (both !== null) now = edited(random(both), now, near);
    if (r.sometimes(75)) now = edited(r, now, near);
    // Some programs write a file with their own line endings, whatever it had.
    const eol = crlf !== r.sometimes(4) ? "\r\n" : "\n";
    side.write(now.lines.join(eol) + (now.ended && now.lines.length ? eol : ""));
  });
}

/** What git says of merging the two, once each has committed what it has. */
async function merged(sides: readonly Clone[], store: string): Promise<"clean" | "conflict"> {
  const heads: string[] = [];
  for (const side of sides) {
    const env = { GIT_OBJECT_DIRECTORY: path.join(store, "objects") };
    await git(side.dir, ["add", "-A"], env);
    await git(side.dir, ["commit", "-q", "--allow-empty", "-m", "work"], env);
    heads.push((await git(side.dir, ["rev-parse", "HEAD"])).split("\n")[1]!);
  }
  const [code, , ...conflicts] = (await git(store, ["merge-tree", "--write-tree", "--allow-unrelated-histories", "--name-only", "--no-messages", heads[0]!, heads[1]!])).trim().split("\n");
  return code === "1" && conflicts.includes(PATH) ? "conflict" : "clean";
}

/**
 * The two agents agree: the later one puts both sides' lines in its own file and proposes them, and the
 * other takes them. Null for files git stores in another form than they lie on disk, which this doesn't write.
 */
async function agreeing(app: ReturnType<typeof comparisons>, store: string, theirs: ConflictLines, later: Clone, other: Clone): Promise<{ later: boolean; other: boolean } | null> {
  if (later.read().includes("\r") || other.read().includes("\r") || fs.existsSync(path.join(later.dir, ".gitattributes"))) return null;
  const secret = secretInExchange(EXCHANGE, (await app.secretOf(later.file))!);
  const own = await app.linesNow(later.file, theirs);
  if (own.result !== "lines") return null;
  const places = own.lines.places.map((place, n) => ({ ...place, lines: ended(place.lines) + ended(theirs.places[n]?.lines ?? "") }));
  await fit(store, later, secret, { ...own.lines, places });
  const proposal = await app.linesNow(later.file, own.lines);
  if (proposal.result !== "lines") return null;
  await fit(store, other, secret, proposal.lines);
  const [a, b] = await Promise.all([later, other].map((side) => app.holds(side.file, proposal.lines)));
  return { later: a!.result === "holds" && a!.theSame, other: b!.result === "holds" && b!.theSame };
}
const ended = (lines: string) => (!lines || lines.endsWith("\n") ? lines : `${lines}\n`);

/** Puts the lines in a side's file as its agent would: in place of its own there, with its other changes left as they are. */
async function fit(store: string, side: Clone, secret: string, lines: ConflictLines): Promise<void> {
  const env = { GIT_OBJECT_DIRECTORY: path.join(store, "objects") };
  const printed = async (args: string[]) => (await git(side.dir, args, env)).replace(/^0\n/, "");
  const ids = (await printed(["rev-list", "--objects", "--no-object-names", "HEAD"])).trim().split("\n");
  const base = ids.find((id) => versionHash(secret, id) === lines.version)!;
  const now = (await printed(["hash-object", "-w", PATH])).trim();
  const ask = async (_: string, args: string[], more?: { input?: string }) => (await run(args, { cwd: store, timeoutMs: 60_000, ...more })).stdout;
  const [own] = await changesBetween({ ask }, [[base, now]]);
  const elsewhere = own!.histogram.filter((change) => !lines.places.some((place) => touch(change, place)));
  const text = withLinesAt(await printed(["cat-file", "blob", base]), [...elsewhere, ...lines.places].sort((a, b) => gapsOf(a)[0] - gapsOf(b)[0]));
  if (text === null) throw new Error("the lines don't fit their version");
  side.write(text);
}
