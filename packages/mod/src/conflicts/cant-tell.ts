// Why two changes couldn't be compared: thrown from wherever that shows, and answered as `cannot-tell`.
// The why is for this computer's log. It holds no line of the file.

export class CantTell extends Error {}

export function cantTell(why: string): never {
  throw new CantTell(why);
}

/** Nothing can be said of the two changes, so all goes as it does with a note alone. */
export interface CannotTell {
  result: "cannot-tell";
  why: string;
}
