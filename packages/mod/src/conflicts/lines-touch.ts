// Whether two sides' changes to one version of a file get in each other's way, as git sees it. Git merges
// two changes when at least one line that neither changed lies between them, and when they are the same
// change. Anything else, one right beside the other too, is a conflict. Lines put in at one place count as
// touching that place.

export interface Place {
  from: number;
  count: number;
}
/** A changed place, and the hash of the lines it holds now. */
export interface HeldPlace extends Place {
  holds: string;
}

/** The place as the gaps between lines it runs from and to: 0 is before the first line. A place with no lines of the version is one gap. */
export const gapsOf = ({ from, count }: Place): [first: number, last: number] => (count ? [from - 1, from - 1 + count] : [from, from]);
export const placeAt = (first: number, last: number): Place => (last > first ? { from: first + 1, count: last - first } : { from: first, count: 0 });

export function touch(a: Place, b: Place): boolean {
  const [aFirst, aLast] = gapsOf(a);
  const [bFirst, bLast] = gapsOf(b);
  return aFirst <= bLast && bFirst <= aLast;
}

const isSameChange = (a: HeldPlace, b: HeldPlace) => a.from === b.from && a.count === b.count && a.holds === b.holds;

/** Those of `mine` that git can't merge with `theirs`. */
export const whereTheyTouch = <P extends HeldPlace>(mine: readonly P[], theirs: readonly HeldPlace[]): P[] => mine.filter((a) => theirs.some((b) => touch(a, b) && !isSameChange(a, b)));
