// Two branches of a repo made at random for the tests, the same again for the same seed: changes on each
// and on main, commits picked from one branch onto another, merges, a branch squashed into main,
// reverts, the file removed and put back, its line endings turned, clocks that are wrong.
//
// It is made as one stream for `git fast-import`, thousands of repos in one go. What a merge or a picked
// commit makes of the file is worked out here, roughly as git does; where two changes touch, one side is
// taken, or both, or something else. Any contents make a history that could have been.

import { asText, changed, random, randomLine, randomText, type Random, type RandomText } from "./random-text.js";

export interface RandomHistory {
  /** What the repo's .gitattributes says; empty for none. */
  attributes: string;
  main: number;
  /** The two branches' last commits, as fast-import marks. */
  tips: [number, number];
}

type Contents = RandomText | null;
interface Branch {
  mark: number;
  text: Contents;
  mode: string;
}
interface Made {
  mark: number;
  before: Contents;
  after: Contents;
}

export const PATH = "src/cart.ts";
const ATTRIBUTES = ["", "", "", "* text=auto\n", "*.ts text eol=crlf\n", "*.ts text eol=lf\n", "* -text\n", "*.ts ident\n"];

/** The stream for `seeds.length` repos, and each one's history. */
export function randomHistories(seeds: readonly number[]): { stream: string; histories: RandomHistory[] } {
  const stream: string[] = [];
  let marks = 0;
  const histories = seeds.map((seed) => {
    const r = random(seed);
    const attributes = r.one(ATTRIBUTES);
    const all: Made[] = [];
    let clock = 1_700_000_000;

    const commit = (parents: readonly Branch[], text: Contents, mode = parents[0]?.mode ?? "100644"): Branch => {
      const mark = ++marks;
      clock += r.under(5000);
      const when = r.sometimes(10) ? clock - r.under(500_000) : clock;
      const message = `change ${r.under(1e9)}`;
      stream.push(`commit refs/made/${mark}\nmark :${mark}\nauthor T <t@example.invalid> ${when} +0000\ncommitter T <t@example.invalid> ${when} +0000\ndata ${message.length}\n${message}\n`);
      parents.forEach((parent, n) => stream.push(`${n ? "merge" : "from"} :${parent.mark}\n`));
      const file = (path: string, contents: string, as = "100644") => stream.push(`M ${as} inline ${path}\ndata ${Buffer.byteLength(contents)}\n${contents}\n`);
      if (!parents.length && attributes) file(".gitattributes", attributes);
      if (!parents.length || r.sometimes(10)) file("other.txt", `${r.under(1e9)}\n`);
      if (text) file(PATH, asText(text), mode);
      else stream.push(`D ${PATH}\n`);
      all.push({ mark, before: parents[0]?.text ?? null, after: text });
      return { mark, text, mode };
    };

    const first: Contents = r.sometimes(80) ? randomText(r, r.sometimes(10) ? 200 : 30) : null;
    if (first && r.sometimes(10)) first.lines = first.lines.map((line) => `${line}\r`);
    let main = commit([], first);
    // Now and then more changes to the file than one check has room for.
    for (let n = r.sometimes(6) ? 45 + r.under(20) : r.under(5); n > 0; n--) main = commit([main], edited(r, main.text));
    const branches: [Branch, Branch, Branch] = [main, main, main];
    const past: Branch[][] = [[main], [main], [main]];

    for (let n = 1 + r.under(12); n > 0; n--) {
      const at = r.under(3);
      const here = branches[at]!;
      const other = (at + 1 + r.under(2)) % 3;
      // As it is, or as it was some commits ago: two branches that each merge an earlier commit of the other's meet in more than one place.
      const there = r.sometimes(35) ? r.one(past[other]!) : branches[other]!;
      const change = r.one(all);
      const does = r.under(100);
      branches[at] =
        does < 34 ? commit([here], edited(r, here.text))
        : does < 58 ? commit([here, there], together(r, r.sometimes(80) ? (r.one(all).after) : here.text, here.text, there.text), r.one([here, there]).mode)
        : does < 74 ? commit([here], together(r, change.before, here.text, change.after))
        : does < 79 ? commit([here], together(r, change.after, here.text, change.before))
        : does < 83 ? commit([here], together(r, first, here.text, there.text))
        : does < 88 ? commit([here, there], here.text)
        : does < 90 ? commit([here, branches[0], there], together(r, first, here.text, there.text))
        : does < 92 ? commit([here], null)
        : does < 94 ? commit([here], here.text && { ...here.text, lines: here.text.lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : `${line}\r`)) })
        : does < 96 ? commit([here], here.text, here.mode === "100644" ? "100755" : "100644")
        // As it was at some commit before, all of it.
        : does < 98 ? commit([here], change.after)
        : there;
      past[at]!.push(branches[at]!);
    }
    return { attributes, main: branches[0].mark, tips: [branches[1].mark, branches[2].mark] as [number, number] };
  });
  return { stream: `${stream.join("")}done\n`, histories };
}

/** One to three changes; a file that is gone comes back. */
export function edited(r: Random, text: Contents, near?: number): RandomText {
  if (!text) return randomText(r);
  const ending = text.lines[0]?.endsWith("\r") ? "\r" : "";
  let now = text;
  for (let n = 1 + r.under(3); n > 0; n--) now = changed(r, now, near);
  return { ...now, lines: now.lines.map((line) => (ending && !line.endsWith("\r") && r.sometimes(95) ? `${line}\r` : line)) };
}

/** What both changes since `base` make of it. */
function together(r: Random, base: Contents, mine: Contents, theirs: Contents): Contents {
  if (!mine || !theirs || !base) return mine && theirs ? r.one([mine, theirs]) : r.sometimes(70) ? (mine ?? theirs) : null;
  const [ours, others] = [sinceThen(base.lines, mine.lines), sinceThen(base.lines, theirs.lines)];
  const lines: string[] = [];
  let at = 0;
  while (at <= base.lines.length) {
    const [a, b] = [ours.get(at), others.get(at)];
    const put = !a || !b || JSON.stringify(a) === JSON.stringify(b) ? (a ?? b) : r.one([a, b, { until: Math.max(a.until, b.until), lines: [...a.lines, ...b.lines] }, { until: a.until, lines: [randomLine(r)] }]);
    if (put) lines.push(...put.lines);
    if (put && put.until > at) at = put.until;
    else {
      if (at < base.lines.length) lines.push(base.lines[at]!);
      at++;
    }
  }
  return { lines, ended: r.one([mine, theirs]).ended };
}

/** The changes between two files, by the line of the first they start at. */
function sinceThen(before: readonly string[], now: readonly string[]): Map<number, { until: number; lines: string[] }> {
  const longest = Array.from({ length: before.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = before.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) longest[i]![j] = before[i] === now[j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  const changes = new Map<number, { until: number; lines: string[] }>();
  let [i, j] = [0, 0];
  while (i < before.length || j < now.length) {
    if (i < before.length && j < now.length && before[i] === now[j]) {
      i++;
      j++;
      continue;
    }
    const from = i;
    const lines: string[] = [];
    while ((i < before.length || j < now.length) && !(i < before.length && j < now.length && before[i] === now[j])) {
      if (j < now.length && (i === before.length || longest[i]![j + 1]! >= longest[i + 1]![j]!)) lines.push(now[j++]!);
      else i++;
    }
    changes.set(from, { until: i, lines });
  }
  return changes;
}
