// Comparing two agents' changes to one file (isoplan-app#490), against real git: two clones of a repo,
// nothing pushed. Each case also asks git what it says once both have committed.

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { MAX_CONFLICT_COMMITS, MAX_CONFLICT_VERSIONS, type ConflictLines } from "@isoplan/protocol";
import { fileKey } from "../data-layer/file-key.js";
import type { RunGit } from "../handoff/git.js";
import { MAX_FILE_BYTES } from "./git-form.js";
import { asItIs, asked, CART, cloneAt, comparisons, FILE, git, gitMerges, twoClones, type Clone } from "./fixture.js";

// Dozens of git commands each, on a machine that may be busy.
vi.setConfig({ testTimeout: 60_000 });

const cannotTell = (why: string) => ({ result: "cannot-tell", why: expect.stringContaining(why) });
const linesOf = (compared: Awaited<ReturnType<typeof asked>>): ConflictLines => {
  if (compared.result !== "touches") throw new Error(`the two don't touch: ${JSON.stringify(compared)}`);
  return compared.lines;
};
/** Both ways round: whoever edited last, the answer is the same. */
const bothWays = async (kim: Clone, sam: Clone) => Promise.all([asked(kim, sam), asked(sam, kim)]);

describe("what two changes to one file are to git", () => {
  const newer = (main: Clone) => main.change("line 1\n", "line 1 newer\nand one more\n");
  test.each<[name: string, sams: [string, string], kims: [string, string], newer: boolean, says: "same" | "clean" | "touches"]>([
    ["the same line", ["line 9\n", "line 9 sam\n"], ["line 9\n", "line 9 kim\n"], false, "touches"],
    ["far apart", ["line 2\n", "line 2 sam\n"], ["line 18\n", "line 18 kim\n"], false, "clean"],
    ["right beside each other", ["line 9\n", "line 9 sam\n"], ["line 10\n", "line 10 kim\n"], false, "touches"],
    ["one line between them", ["line 9\n", "line 9 sam\n"], ["line 11\n", "line 11 kim\n"], false, "clean"],
    ["both put a line in at one place", ["line 9\n", "line 9\nsam\n"], ["line 9\n", "line 9\nkim\n"], false, "touches"],
    ["one takes out what the other changed", ["line 9\n", ""], ["line 9\n", "line 9 kim\n"], false, "touches"],
    ["both files the same now", ["line 9\n", "line 9 both\n"], ["line 9\n", "line 9 both\n"], false, "same"],
    ["only the later side fitted its change", ["line 9\n", "line 9 sam\n"], ["line 9\n", "line 9 sam and kim\n"], false, "touches"],
    ["the first line and the last", ["line 1\n", "line 1 sam\n"], ["line 20\n", "line 20 kim\n"], false, "clean"],
    ["both at the end of the file", ["line 20\n", "line 20\nsam\n"], ["line 20\n", "line 20\nkim\n"], false, "touches"],
    ["one takes the last line's end away", ["line 20\n", "line 20"], ["line 20\n", "line 20\nkim\n"], false, "touches"],
    ["main a commit apart, the same line", ["line 9\n", "line 9 sam\n"], ["line 9\n", "line 9 kim\n"], true, "touches"],
    ["main a commit apart, far apart", ["line 15\n", "line 15 sam\n"], ["line 9\n", "line 9 kim\n"], true, "clean"],
    ["main a commit apart, and Sam changed what is newer there", ["line 2\n", "line 2 sam\n"], ["line 9\n", "line 9 kim\n"], true, "touches"],
  ])("%s", async (_, sams, kims, mainMoved, says) => {
    const { kim, sam } = twoClones(mainMoved ? { newer } : {});
    sam.change(...sams);
    kim.change(...kims);
    const [kimsSide, samsSide] = await bothWays(kim, sam);
    expect([kimsSide.result, samsSide.result]).toEqual([says, says]);
    expect(gitMerges(kim, sam)).toBe(says === "touches" ? "conflict" : "clean");
  });

  test("committed or not makes no difference", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 sam\n");
    sam.commit();
    sam.change("line 3\n", "line 3 sam\n");
    kim.change("line 9\n", "line 9 kim\n");
    expect(linesOf(await asked(kim, sam)).places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\n" }]);
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("the lines sent are only where the two touch, and nothing else of the file", async () => {
    const { kim, sam } = twoClones();
    for (const n of [2, 9, 13, 17]) sam.change(`line ${n}\n`, `line ${n} sam\n`);
    kim.change("line 9\n", "line 9 kim\n");
    kim.change("line 13\n", "");
    expect(linesOf(await asked(kim, sam)).places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\n" }, { from: 13, count: 1, lines: "line 13 sam\n" }]);
  });

  // The two have the same newest version, by two commits, and git goes by the version before it.
  test("the same commit picked onto both branches, then changes on either side of it", async () => {
    const { kim, sam } = twoClones();
    for (const each of [sam, kim]) {
      each.change("line 10\n", "line 10 picked\n");
      each.commit(`picked by ${path.basename(each.dir)}`);
    }
    sam.change("line 9\n", "line 9 sam\n");
    kim.change("line 11\nline 12\n", "line 11 kim\nline 12 kim\n");
    const [kimsSide, samsSide] = await bothWays(kim, sam);
    expect([kimsSide.result, samsSide.result]).toEqual(["touches", "touches"]);
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  // Compared with an old version, everything main changed since is part of both changes, and theirs touch.
  test("changes far apart are clean, however much main changed the file before", async () => {
    const { kim, sam } = twoClones({
      newer(main) {
        for (let n = 1; n <= 4; n++) {
          main.write(main.read().replaceAll(/line (\d+).*/g, `line $1 again ${n}`));
          main.commit();
        }
        main.change("line 20", "line 20, last");
      },
    });
    git(sam.dir, "pull", "-q", "origin", "main");
    sam.change("line 2 ", "line 2 sam ");
    kim.change("line 18 ", "line 18 kim ");
    const [kimsSide, samsSide] = await bothWays(kim, sam);
    expect([kimsSide.result, samsSide.result]).toEqual(["clean", "clean"]);
    expect(gitMerges(kim, sam)).toBe("clean");
  });

  test("a third side: after Sam and Kim have the same lines, Sam agrees on others with Lee, and the two differ again", async () => {
    const { kim, sam } = twoClones();
    for (const each of [sam, kim]) each.change("line 9\n", "line 9 sam and kim\n");
    expect((await asked(kim, sam)).result).toBe("same");
    // Elsewhere, both have changes of their own now: what they agreed on is one change to git.
    sam.change("line 2\n", "line 2 sam\n");
    kim.change("line 18\n", "line 18 kim\n");
    expect((await asked(kim, sam)).result).toBe("clean");
    sam.change("line 9 sam and kim\n", "line 9 sam, kim and lee\n");
    expect(linesOf(await asked(kim, sam)).places).toEqual([{ from: 9, count: 1, lines: "line 9 sam, kim and lee\n" }]);
    expect(gitMerges(kim, sam)).toBe("conflict");
  });
});

describe("line endings and .gitattributes", () => {
  const checkOutAgain = (clone: Clone, autocrlf: string) => {
    git(clone.dir, "config", "core.autocrlf", autocrlf);
    fs.unlinkSync(clone.file);
    git(clone.dir, "checkout", "--", FILE);
  };

  test("Windows line endings here and none there: one changed line is one changed line", async () => {
    const { kim, sam } = twoClones();
    checkOutAgain(kim, "true");
    expect(kim.read()).toContain("line 9\r\n");
    kim.change("line 9\r\n", "line 9 kim\r\n");
    sam.change("line 9\n", "line 9 sam\n");
    const app = comparisons();
    const theirs = linesOf(await asked(kim, sam, app));
    expect(theirs.places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\n" }]);
    expect(await app.marked(kim.file, theirs, "Sam's agent")).toEqual({ result: "marked", blocks: ["line 6\nline 7\nline 8\n<<<<<<< yours\nline 9 kim\n=======\nline 9 sam\n>>>>>>> Sam's agent\nline 10\nline 11\nline 12"] });
    // Once both have the same lines the files are the same to git, though not on disk.
    kim.change("line 9 kim\r\n", "line 9 sam\r\n");
    expect((await asked(kim, sam, app)).result).toBe("same");
  });

  // `git add` leaves such a file's line endings alone, whatever the setting: `git hash-object` doesn't.
  test("a file the repo itself has with Windows line endings", async () => {
    const { kim, sam } = twoClones({ files: { [FILE]: CART.replaceAll("\n", "\r\n") } });
    git(kim.dir, "config", "core.autocrlf", "true");
    kim.change("line 9\r\n", "line 9 kim\r\n");
    sam.change("line 18\r\n", "line 18 sam\r\n");
    expect((await asked(kim, sam)).result).toBe("clean");
    sam.change("line 9\r\n", "line 9 sam\r\n");
    const theirs = linesOf(await asked(kim, sam));
    expect(theirs.places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\r\n" }]);
    // Git ends the lines it marks a conflict with as the file does.
    expect(await comparisons().marked(kim.file, theirs, "Sam's agent")).toEqual({ result: "marked", blocks: ["line 6\nline 7\nline 8\n<<<<<<< yours\nline 9 kim\n=======\nline 9 sam\n>>>>>>> Sam's agent\nline 10\nline 11\nline 12"] });
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("the same line on both sides, but for its ending", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 both\n");
    kim.change("line 9\n", "line 9 both\r\n");
    const app = comparisons();
    // Shown beside each other the two look the same, so no agent could fit them together.
    expect(await app.marked(kim.file, linesOf(await asked(kim, sam, app)), "Sam's agent")).toEqual(cannotTell("only in their line endings"));
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("what git turns itself: UTF-16, and the id it puts in a file", async () => {
    const { kim, sam } = twoClones({ files: { ".gitattributes": "*.ts text working-tree-encoding=UTF-16LE ident\n", [FILE]: "" } });
    for (const each of [kim, sam]) {
      fs.writeFileSync(each.file, Buffer.from(`$Id: ${each.dir.length} $\n${CART}`, "utf16le"));
      each.commit("in UTF-16");
    }
    expect((await asked(kim, sam)).result).toBe("same");
  });

  test("a file a program of the repo's turns or merges isn't compared, and the program isn't run", async () => {
    const { root, kim, sam } = twoClones({ files: { ".gitattributes": "*.ts filter=vault\n*.lock merge=union\n*.bin -merge\n", "a.lock": CART, "a.bin": CART } });
    sam.change("line 9\n", "line 9 sam\n");
    kim.change("line 9\n", "line 9 kim\n");
    // A name with no program behind it does nothing.
    expect((await asked(kim, sam)).result).toBe("touches");
    const ran = path.join(root, "ran");
    git(sam.dir, "config", "filter.vault.clean", `touch '${ran.replaceAll("\\", "/")}'; cat`);
    expect(await asked(kim, sam)).toEqual(cannotTell("the program vault turn the file"));
    const app = comparisons();
    for (const file of ["a.lock", "a.bin"]) expect(await app.numbers(path.join(sam.dir, file), null)).toEqual(cannotTell("its own way to merge the file"));
    git(kim.dir, "config", "merge.default", "ours-first");
    expect(await app.numbers(kim.file, null)).toEqual(cannotTell("its own way to merge the file (ours-first)"));
    expect(fs.existsSync(ran)).toBe(false);
  });
});

describe("what can't be told", () => {
  test("a file that is gone, or renamed, on either side", async () => {
    const { kim, sam } = twoClones();
    kim.change("line 9\n", "line 9 kim\n");
    git(sam.dir, "mv", FILE, "src/basket.ts");
    expect(await asked(kim, sam)).toEqual(cannotTell("the file is gone"));
    expect(await asked(sam, kim)).toEqual(cannotTell("the file is gone"));
    // And with its folder, once that is empty.
    git(sam.dir, "mv", "src/basket.ts", "basket.ts");
    fs.rmdirSync(path.join(sam.dir, "src"));
    const app = comparisons();
    expect(await asked(kim, sam, app)).toEqual(cannotTell("the file is gone"));
    expect(await app.secretOf(sam.file)).toBe(await app.secretOf(kim.file));
  });

  test("a file renamed since the two branches parted", async () => {
    const { kim, sam } = twoClones();
    for (const each of [sam, kim]) {
      git(each.dir, "mv", FILE, "src/basket.ts");
      each.commit(`renamed by ${path.basename(each.dir)}`);
      each.write(CART.replace("line 9\n", `line 9 ${path.basename(each.dir)}\n`), "src/basket.ts");
    }
    const app = comparisons();
    const said = await app.numbers(path.join(kim.dir, "src/basket.ts"), null);
    if (said.result !== "numbers") throw new Error(said.why);
    expect(await app.compare(path.join(sam.dir, "src/basket.ts"), said.numbers, null)).toEqual(cannotTell("no version of the file in common"));
  });

  test("a file new on both sides, unless both are the same", async () => {
    const { kim, sam } = twoClones();
    for (const each of [kim, sam]) each.write("export {};\n", "src/new.ts");
    const app = comparisons();
    const compared = async () => {
      const said = await app.numbers(path.join(kim.dir, "src/new.ts"), null);
      if (said.result !== "numbers") throw new Error(said.why);
      return app.compare(path.join(sam.dir, "src/new.ts"), said.numbers, null);
    };
    expect(await compared()).toEqual({ result: "same" });
    sam.write("export {};\n\n", "src/new.ts");
    expect(await compared()).toEqual(cannotTell("no version of the file in common"));
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("what isn't text, isn't UTF-8, is too long or isn't a file", async () => {
    const { kim } = twoClones();
    const app = comparisons();
    const latin1 = Buffer.from("caf\xe9\n", "latin1");
    for (const [contents, why] of [[Buffer.from("a\0b\n"), "isn't text"], [latin1, "isn't text in UTF-8"], [Buffer.alloc(MAX_FILE_BYTES + 1, "a"), "too long"]] as const) {
      fs.writeFileSync(kim.file, contents);
      expect(await app.numbers(kim.file, null)).toEqual(cannotTell(why));
    }
    expect(await app.numbers(path.join(kim.dir, "src"), null)).toEqual(cannotTell("isn't a file"));
  });

  test("more lines than one side sends the other", async () => {
    const { kim, sam } = twoClones();
    sam.write(CART.replace("line 9\n", "sam\n".repeat(30)));
    kim.change("line 9\n", "line 9 kim\n");
    expect(await asked(kim, sam, comparisons({ linesMax: 29 }))).toEqual(cannotTell("are 30, too many to send"));
    expect((await asked(kim, sam, comparisons({ linesMax: 30 }))).result).toBe("touches");
    sam.write(CART.replace("line 9\n", `${"s".repeat(33 * 1024)}\n`));
    expect(await asked(kim, sam)).toEqual(cannotTell("too many to send"));
  });

  test("a merge that isn't finished, a folder that is in no repo, a repo with no commit, and a git that takes too long", async () => {
    const { root, kim, main } = twoClones({ newer: (its) => its.change("line 9\n", "line 9 newer\n") });
    git(kim.dir, "reset", "-q", "--hard", "HEAD~1");
    kim.change("line 9\n", "line 9 kim\n");
    kim.commit();
    expect(() => git(kim.dir, "merge", "-q", "origin/main")).toThrow();
    const app = comparisons();
    expect(await app.numbers(kim.file, null)).toEqual(cannotTell("a merge in this checkout"));
    fs.mkdirSync(path.join(root, "plain/src"), { recursive: true });
    const plain = cloneAt(path.join(root, "plain"));
    plain.write(CART);
    expect(await app.numbers(plain.file, null)).toEqual(cannotTell("isn't in a git checkout"));
    git(plain.dir, "init", "-q");
    expect(await app.numbers(plain.file, null)).toEqual(cannotTell("no commit yet"));
    expect(await app.secretOf(plain.file)).toBeNull();
    expect(await comparisons({ timeoutMs: 0 }).numbers(main.file, null)).toEqual(cannotTell("took too long"));
    const none: RunGit = async () => ({ code: null, stdout: "", stderr: "spawn git ENOENT", timedOut: false });
    expect(await comparisons({ run: none }).numbers(main.file, null)).toEqual(cannotTell("git couldn't be run"));
  });

  // Each stops at another file, so src/cart.ts has no conflict in it, and what is still to come isn't in it either.
  test.each<[name: string, start: (sam: Clone) => string[]]>([
    ["a rebase", () => ["rebase", "origin/main"]],
    ["a rebase by patches", () => ["rebase", "--apply", "origin/main"]],
    ["several picks", (sam) => {
      const [first, last] = ["HEAD~1", "HEAD"].map((rev) => git(sam.dir, "rev-parse", rev));
      git(sam.dir, "reset", "-q", "--hard", "origin/main");
      return ["cherry-pick", first!, last!];
    }],
  ])("%s that isn't finished, on either side", async (_, start) => {
    const { kim, sam, main } = twoClones({ files: { "other.txt": "a\n" } });
    main.write("main's\n", "other.txt");
    main.commit("main moved");
    git(main.dir, "push", "-q", "origin", "main");
    sam.write("sam's\n", "other.txt");
    sam.commit("one");
    sam.change("line 5\n", "sam's 5\n");
    sam.commit("two");
    git(sam.dir, "fetch", "-q");
    kim.change("line 5\n", "kim's 5\n");
    expect((await asked(kim, sam)).result).toBe("touches");
    const stopped = start(sam);
    expect(() => git(sam.dir, ...stopped)).toThrow();
    expect(sam.read()).toBe(CART);
    for (const said of await bothWays(kim, sam)) expect(said).toEqual(cannotTell("in this checkout isn't finished"));
    sam.write("both\n", "other.txt");
    git(sam.dir, "add", "-A");
    git(sam.dir, "-c", "core.editor=true", stopped[0]!, "--continue");
    expect((await asked(kim, sam)).result).toBe("touches");
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("a shallow clone has no secret, so nothing can be opened for it", async () => {
    const { root, remote, kim } = twoClones({ newer: (main) => main.change("line 9\n", "line 9 newer\n") });
    git(root, "clone", "-q", "--depth=1", `file://${remote.replaceAll("\\", "/")}`, "shallow");
    const shallow = cloneAt(path.join(root, "shallow"));
    const app = comparisons();
    expect(await app.secretOf(shallow.file)).toBeNull();
    expect(await app.numbers(shallow.file, null)).toEqual(cannotTell("first commit isn't in this clone"));
    expect(await app.secretOf(kim.file)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("an agent's edit that isn't in its checkout's file", () => {
  /** Sam's agent changed line 5, as Kim's did, and then `since`: what each side's app is told, whoever edited last. */
  async function sams(since: (sam: Clone, main: Clone) => void) {
    const { kim, sam, main } = twoClones();
    kim.change("line 5\n", "kim's 5\n");
    const at = Date.now();
    sam.change("line 5\n", "sam's 5\n");
    since(sam, main);
    const app = comparisons();
    return [await asked(kim, sam, app, { later: at, other: at }), await asked(sam, kim, app, { later: at, other: at })];
  }

  test.each<[name: string, since: (sam: Clone) => void]>([
    ["committed, and another branch checked out", (sam) => (sam.commit(), git(sam.dir, "switch", "-q", "main"))],
    ["committed, and another branch has its own change", (sam) => (sam.commit(), git(sam.dir, "switch", "-q", "-c", "other", "origin/main"), sam.change("line 15\n", "sam's 15\n"))],
    ["in a stash", (sam) => git(sam.dir, "stash", "-q")],
    ["in a stash, and the file changed since", (sam) => (git(sam.dir, "stash", "-q"), sam.change("line 15\n", "sam's 15\n"))],
    ["on a branch that main went on without", (sam) => (sam.commit(), git(sam.dir, "branch", "kept"), git(sam.dir, "reset", "-q", "--hard", "origin/main"))],
    ["taken back", (sam) => git(sam.dir, "checkout", "-q", "--", FILE)],
  ])("%s", async (_, since) => {
    expect((await sams(since)).map(({ result }) => result)).toEqual(["cannot-tell", "cannot-tell"]);
  });

  test.each<[name: string, since: (sam: Clone, main: Clone) => void]>([
    ["committed", (sam) => sam.commit()],
    ["taken along to a new branch", (sam) => git(sam.dir, "switch", "-q", "-c", "other")],
    ["committed, and on a new branch made from it", (sam) => (sam.commit(), git(sam.dir, "switch", "-q", "-c", "other"))],
    ["in a stash for a while", (sam) => (git(sam.dir, "stash", "-q"), git(sam.dir, "stash", "pop", "-q"))],
    ["back on its branch, brought up to a newer main", (sam, main) => {
      main.change("line 15\n", "main's 15\n");
      main.commit("main moved");
      git(main.dir, "push", "-q", "origin", "main");
      sam.commit();
      git(sam.dir, "switch", "-q", "main");
      git(sam.dir, "pull", "-q", "origin", "main");
      git(sam.dir, "switch", "-q", "sam");
      git(sam.dir, "rebase", "-q", "main");
    }],
  ])("it still is there: %s", async (_, since) => {
    expect((await sams(since)).map(({ result }) => result)).toEqual(["touches", "touches"]);
  });
});

describe("which commits both have", () => {
  test("a file changed far more often than a check has room for", async () => {
    const { kim, sam, main } = twoClones();
    const changed = MAX_CONFLICT_COMMITS + 15;
    for (let n = 1; n <= changed; n++) {
      main.change(/line 5.*\n/.exec(main.read())![0], `line 5, ${n}\n`);
      main.commit();
    }
    git(main.dir, "push", "-q", "origin", "main");
    for (const each of [kim, sam]) git(each.dir, "pull", "-q", "origin", "main");
    for (let n = 1; n <= MAX_CONFLICT_VERSIONS + 2; n++) {
      kim.change(/line 9.*\n/.exec(kim.read())![0], `line 9 kim ${n}\n`);
      kim.commit();
    }
    const app = comparisons();
    const said = await app.numbers(kim.file, null);
    if (said.result !== "numbers") throw new Error(said.why);
    expect([said.numbers.versions.length, said.numbers.history.commits.length, typeof said.numbers.history.older]).toEqual([MAX_CONFLICT_VERSIONS, MAX_CONFLICT_COMMITS, "string"]);
    sam.change("line 15\n", "line 15 sam\n");
    expect(await app.compare(sam.file, said.numbers, null)).toEqual({ result: "clean" });
    sam.change("line 9\n", "line 9 sam\n");
    expect(linesOf(await app.compare(sam.file, said.numbers, null)).places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\n" }]);
    // The commits it had no room for are another history's: where the two meet may be among them.
    expect(await app.compare(sam.file, { ...said.numbers, history: { ...said.numbers.history, older: said.numbers.history.commits[0] } }, null)).toEqual(cannotTell("older changes to the file that aren't in this one"));
    // An app that doesn't say which commits it has.
    expect(await app.compare(sam.file, { ...said.numbers, history: undefined }, null)).toEqual(cannotTell("which commits it has"));
  }, 120_000);

  test("two branches that meet in two places, with a change to the file in each", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 3\n", "line 3 sam\n");
    const sams = sam.commit();
    kim.change("line 16\n", "line 16 kim\n");
    const kims = kim.commit();
    git(kim.dir, "fetch", "-q", sam.dir, "HEAD");
    git(sam.dir, "fetch", "-q", kim.dir, "HEAD");
    git(kim.dir, "merge", "-q", "--no-edit", sams);
    git(sam.dir, "merge", "-q", "--no-edit", kims);
    kim.change("line 9\n", "line 9 kim\n");
    expect(await asked(kim, sam)).toEqual(cannotTell("meet in more than one place"));
  });

  // `git log` leaves such a branch out of the file's history, and the two meet in it.
  test("a branch merged with nothing of it taken", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 tried\n");
    const tried = sam.commit();
    git(kim.dir, "fetch", "-q", sam.dir, "HEAD");
    git(kim.dir, "merge", "-q", "-s", "ours", "--no-edit", tried);
    kim.change("line 18\n", "line 18 kim\n");
    sam.change("line 9 tried\n", "line 9 tried again\n");
    const [kimsSide, samsSide] = await bothWays(kim, sam);
    expect([kimsSide.result, samsSide.result]).toEqual(["touches", "touches"]);
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("two branches made from such a merge", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 tried\n");
    const tried = sam.commit();
    git(kim.dir, "fetch", "-q", sam.dir, "HEAD");
    git(kim.dir, "merge", "-q", "-s", "ours", "--no-edit", tried);
    git(sam.dir, "fetch", "-q", kim.dir, "HEAD");
    git(sam.dir, "reset", "-q", "--hard", "FETCH_HEAD");
    // As it was on the branch nothing was taken from.
    kim.change("line 9\n", "line 9 tried\n");
    sam.change("line 9\n", "line 9 sam\n");
    const [kimsSide, samsSide] = await bothWays(kim, sam);
    expect([kimsSide.result, samsSide.result]).toEqual(["touches", "touches"]);
    expect(gitMerges(kim, sam)).toBe("conflict");
  });

  test("another repo's file is never taken for this one's", async () => {
    const [kim, sam] = [twoClones().kim, twoClones({ files: { "other.txt": "another first commit\n" } }).sam];
    expect(kim.read()).toBe(sam.read());
    expect(await asked(kim, sam)).toEqual(cannotTell("no version of the file in common"));
  });
});

describe("whatever the clone is", () => {
  test("two worktrees of one repo", async () => {
    const { root, kim } = twoClones();
    git(kim.dir, "worktree", "add", "-q", path.join(root, "second"), "-b", "second");
    const second = cloneAt(path.join(root, "second"));
    kim.change("line 9\n", "line 9 kim\n");
    second.change("line 10\n", "line 10 second\n");
    expect(linesOf(await asked(second, kim)).places).toEqual([{ from: 9, count: 1, lines: "line 9 kim\n" }]);
    second.write(CART.replace("line 12\n", "line 12 second\n"));
    expect((await asked(second, kim)).result).toBe("clean");
  });

  test("a clone that left out old contents: what isn't there isn't fetched", async () => {
    const { root, remote, sam } = twoClones({ newer: (main) => main.change("line 9\n", "line 9 newer\n") });
    git(remote, "config", "uploadpack.allowFilter", "true");
    git(root, "clone", "-q", "--filter=blob:none", `file://${remote.replaceAll("\\", "/")}`, "partial");
    const partial = cloneAt(path.join(root, "partial"));
    git(sam.dir, "pull", "-q", "origin", "main");
    sam.change("line 9 newer\n", "line 9 sam\n");
    partial.change("line 9 newer\n", "line 9 partial\n");
    const before = asItIs(partial.dir);
    const said = await comparisons().numbers(partial.file, null);
    expect(said).toMatchObject({ result: "numbers", numbers: { versions: [{ changed: [{ from: 9, count: 1 }] }] } });
    expect(asItIs(partial.dir)).toEqual(before);
    expect((await asked(partial, sam)).result).toBe("touches");
  });

  test("a repo whose ids are SHA-256", async () => {
    const { kim, sam } = twoClones({ init: ["--object-format=sha256"] });
    sam.change("line 9\n", "line 9 sam\n");
    kim.change("line 9\n", "line 9 kim\n");
    expect((await asked(kim, sam)).result).toBe("touches");
    sam.change("line 9 sam\n", "line 9\n");
    expect((await asked(kim, sam)).result).toBe("clean");
  });

  test("a path given in other capitals than git has it in, where that is one file", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 sam\n");
    kim.change("line 9\n", "line 9 kim\n");
    if (git(kim.dir, "config", "--get", "core.ignorecase") !== "true") return;
    expect((await asked({ ...kim, file: path.join(kim.dir, "SRC/Cart.ts") }, sam)).result).toBe("touches");
  });

  test("a file whose name git reads something into", async () => {
    const name = "-[id] (top) é;'!.ts";
    const { kim, sam } = twoClones({ files: { [name]: CART, "-i (top) é;'!.ts": "" } });
    const [kims, sams] = [kim, sam].map((each) => ({ ...each, file: path.join(each.dir, name) }));
    for (const each of [kims!, sams!]) each.write(CART.replace("line 9\n", `line 9 ${path.basename(each.dir)}\n`), name);
    expect(linesOf(await asked(kims!, sams!)).places).toEqual([{ from: 9, count: 1, lines: "line 9 sam\n" }]);
  });
});

// It runs after an agent's edits, while its person may be using git in the same folder.
test("nothing of the repo changes, none of its hooks run and git starts no watcher, whatever is asked", async () => {
  const { root, kim, sam } = twoClones();
  const ran = path.join(root, "ran").replaceAll("\\", "/");
  for (const each of [kim, sam]) {
    const hooks = path.join(each.dir, ".git/hooks");
    fs.mkdirSync(hooks, { recursive: true });
    for (const hook of ["post-index-change", "fsmonitor-watchman", "pre-commit", "post-checkout"]) fs.writeFileSync(path.join(hooks, hook), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    git(each.dir, "config", "core.fsmonitor", ".git/hooks/fsmonitor-watchman");
    git(each.dir, "config", "core.splitIndex", "true");
    git(each.dir, "config", "diff.external", `touch '${ran}'`);
    each.write("not added\n", "src/untracked.ts");
  }
  sam.change("line 9\n", "line 9 sam\n");
  kim.change("line 9\n", "line 9 kim\n");
  // The file's time no longer matches the index's, as after an editor's save: a git command on the real index would write it.
  for (const each of [kim, sam]) fs.utimesSync(path.join(each.dir, FILE), new Date(), new Date(Date.now() - 5000));
  fs.rmSync(ran, { force: true });
  const before = [kim, sam].map((each) => asItIs(each.dir));
  const app = comparisons();
  const theirs = linesOf(await asked(kim, sam, app));
  expect(await app.marked(kim.file, theirs, "Sam's agent")).toMatchObject({ result: "marked", blocks: [expect.any(String)] });
  expect(await app.linesNow(kim.file, theirs)).toMatchObject({ result: "lines" });
  expect(await app.holds(kim.file, theirs)).toMatchObject({ result: "holds", theSame: false });
  expect((await app.numbers(path.join(kim.dir, "src/untracked.ts"), null)).result).toBe("numbers");
  expect(fs.existsSync(ran)).toBe(false);
  expect([kim, sam].map((each) => asItIs(each.dir))).toEqual(before);
});

describe("what was said is opened with the file itself", () => {
  test("two clones have the same secret for a version, whatever branch is checked out by now, and another for each version", async () => {
    const { kim, sam } = twoClones({ newer: (main) => main.change("line 15\n", "main's 15\n") });
    const app = comparisons();
    const versions = async (clone: Clone) => {
      const said = await app.numbers(clone.file, null);
      return said.result === "numbers" ? said.numbers.versions.map(({ version }) => version) : [];
    };
    const [newest, first] = await versions(kim);
    expect(await versions(sam)).toEqual([first]);
    const secret = await app.secretFor(kim.file, first!);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(await app.secretFor(sam.file, first!)).toBe(secret);
    expect(await app.secretFor(kim.file, newest!)).not.toBe(secret);
    expect(await app.secretFor(sam.file, newest!)).toBeNull();
    // Kim goes back to where Sam is, and has main's version on another branch alone.
    git(kim.dir, "reset", "-q", "--hard", "HEAD~1");
    expect(await app.secretFor(kim.file, newest!)).not.toBeNull();
  });

  test("a file is found by its key, however it is capitalised, new ones too", async () => {
    const { kim } = twoClones();
    kim.write("new\n", "docs/New.md");
    const root = git(kim.dir, "rev-list", "--max-parents=0", "HEAD");
    const near = path.join(kim.dir, "file");
    for (const [name, key] of [[FILE, FILE], ["docs/New.md", "docs/new.md"]] as const) expect(path.normalize((await comparisons().fileWithKey(near, fileKey(root, key)))!)).toBe(path.normalize(path.join(kim.dir, name)));
    expect(await comparisons().fileWithKey(near, fileKey(root, "gone.ts"))).toBeNull();
  });
});

describe("agreeing on the lines", () => {
  test("whoever proposes sends its own file's lines where the two touch, and the other has them once its own file does", async () => {
    const { kim, sam } = twoClones();
    sam.change("line 9\n", "line 9 sam\n");
    sam.change("line 2\n", "line 2 sam\n");
    kim.change("line 9\nline 10\n", "line 9 kim\nline 10 kim\n");
    const app = comparisons();
    const theirs = linesOf(await asked(kim, sam, app));
    kim.change("line 9 kim\n", "line 9 sam and kim\n");
    const proposed = await app.linesNow(kim.file, theirs);
    if (proposed.result !== "lines") throw new Error(proposed.why);
    // Kim's own change beside Sam's is in it: with only line 9 agreed, git would still have a conflict.
    expect(proposed.lines.places).toEqual([{ from: 9, count: 2, lines: "line 9 sam and kim\nline 10 kim\n" }]);
    expect(await app.holds(kim.file, proposed.lines)).toEqual({ result: "holds", theSame: true, holds: proposed.holds });

    const before = await app.holds(sam.file, proposed.lines);
    expect(before).toMatchObject({ result: "holds", theSame: false });
    expect(before).not.toMatchObject({ holds: proposed.holds });
    expect(await app.marked(sam.file, proposed.lines, "Kim's agent")).toMatchObject({ blocks: [expect.stringContaining("<<<<<<< yours\nline 9 sam\nline 10\n=======\nline 9 sam and kim\nline 10 kim\n>>>>>>> Kim's agent")] });
    sam.change("line 9 sam\nline 10\n", "line 9 sam and kim\nline 10 kim\n");
    expect(await app.holds(sam.file, proposed.lines)).toEqual({ result: "holds", theSame: true, holds: proposed.holds });
    // A change of its own right beside them would be a conflict again.
    sam.change("line 11\n", "line 11 sam\n");
    expect(await app.holds(sam.file, proposed.lines)).toMatchObject({ theSame: false });
    sam.change("line 11 sam\n", "line 11\n");
    expect(gitMerges(kim, sam)).toBe("clean");
  });

  test("lines that git merges after all have no marked block", async () => {
    const { kim, sam } = twoClones();
    kim.change("line 18\n", "line 18 kim\n");
    sam.change("line 18\n", "line 18 sam\n");
    const app = comparisons();
    const theirs = linesOf(await asked(kim, sam, app));
    expect(await app.marked(kim.file, { ...theirs, places: [{ from: 2, count: 1, lines: "line 2 sam\n" }] }, "Sam's agent")).toEqual({ result: "marked", blocks: [] });
    for (const wrong of [{ ...theirs, version: "0".repeat(32) }, { ...theirs, places: [{ from: 40, count: 1, lines: "x\n" }] }, { ...theirs, places: [{ from: 9, count: 1, lines: "no end" }] }]) expect((await app.marked(kim.file, wrong, "Sam's agent")).result).toBe("cannot-tell");
  });
});
