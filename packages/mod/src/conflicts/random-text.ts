// Files and changes to them made at random for the tests, the same again for the same seed: with the
// lines a file repeats (blank ones, closing braces), blocks that move, a last line with no end, and
// changes that fall beside or onto one another more often than people's do.

/** Numbers at random from a seed (mulberry32). */
export interface Random {
  /** A whole number under `n`. */
  under(n: number): number;
  /** Whether something that happens `percent` times in a hundred does. */
  sometimes(percent: number): boolean;
  one<T>(of: readonly T[]): T;
}

export function random(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const under = (n: number) => Math.floor(next() * n);
  return { under, sometimes: (percent) => next() * 100 < percent, one: (of) => of[under(of.length)]! };
}

/** A file as its lines, without their ends, and whether the last has one. */
export interface RandomText {
  lines: string[];
  ended: boolean;
}

export const asText = ({ lines, ended }: RandomText) => (lines.length ? lines.join("\n") + (ended ? "\n" : "") : "");

const REPEATED = ["", "}", "  }", "{", "  return total;", "end"];
export const randomLine = (r: Random) => (r.sometimes(35) ? r.one(REPEATED) : `${r.one(["let", "if", "add", "total"])} ${r.under(r.one([4, 40, 4000]))}`);

export function randomText(r: Random, most = 30): RandomText {
  return { lines: Array.from({ length: r.under(most) + (r.sometimes(95) ? 1 : 0) }, () => randomLine(r)), ended: r.sometimes(85) };
}

/** One change to it. `near`: a line it is likely to be close to. */
export function changed(r: Random, { lines, ended }: RandomText, near?: number): RandomText {
  const now = [...lines];
  const at = near !== undefined && r.sometimes(60) ? Math.max(0, Math.min(now.length, near + r.under(5) - 2)) : r.one([0, now.length, r.under(now.length + 1), r.under(now.length + 1), r.under(now.length + 1)]);
  const some = () => Array.from({ length: 1 + r.under(3) }, () => randomLine(r));
  switch (r.under(8)) {
    case 0:
    case 1:
    case 2:
      now.splice(at, 1 + r.under(2), ...some());
      break;
    case 3:
    case 4:
      now.splice(at, 0, ...some());
      break;
    case 5:
      now.splice(at, 1 + r.under(3));
      break;
    case 6: {
      const block = now.splice(at, 1 + r.under(4));
      now.splice(r.under(now.length + 1), 0, ...block);
      break;
    }
    // The same line once more, where git can't tell which of the two is new.
    default:
      if (now.length) now.splice(at, 0, now[Math.min(at, now.length - 1)]!);
  }
  return { lines: now, ended: r.sometimes(4) ? !ended : ended };
}

/** Two sides' changes to one version, often close to each other and sometimes partly the same. */
export function twoSides(r: Random, base: RandomText): [RandomText, RandomText] {
  const near = r.under(base.lines.length + 1);
  const both = r.sometimes(25) ? changed(r, base, near) : base;
  const side = () => Array.from({ length: r.under(4) }).reduce<RandomText>((text) => changed(r, text, near), both);
  return [side(), side()];
}
