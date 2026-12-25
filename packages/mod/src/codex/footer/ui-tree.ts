// The parts of Codex's footer elements Isoplan draws with, version 1 of them, which every Codex Isoplan
// takes has. Codex refuses a whole footer over one element, property or value it doesn't know, so a
// newer one goes here only with the version it came with checked where it is drawn (`Snapshot.elements`).

/** A named colour follows the person's own theme. */
export type Color = "primary" | "surface" | "accent" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white" | "black" | StatusColor | `#${string}`;
/** The colours Codex's own items have in its own footer. */
export type StatusColor = `status-${"model" | "path" | "branch" | "state" | "usage" | "limit" | "metadata" | "mode" | "thread" | "progress"}`;

export interface TextProps {
  color?: Color;
  weight?: "normal" | "bold";
  underline?: boolean;
  preserveWhitespace?: boolean;
  /** Its most rows, however many it needs. With it a word longer than a row, such as an address, goes on in the next; without it, it is cut. */
  maxLines?: number;
}

export interface RowProps {
  /** Columns between its items, and blank lines between its lines unless `rowGap` says another number. */
  gap: number;
  rowGap?: number;
  background?: Color;
  /** Without it a row that is too long squeezes its items into narrow columns nobody can read. */
  wrap?: "wrap" | "nowrap";
  justify?: "start" | "center" | "end" | "between";
}

export type Element =
  | string
  | { type: "text"; props?: TextProps; children: Element[] }
  | { type: "link"; props: { href: string }; children: Element[] }
  | { type: "row"; props: RowProps; children: Element[] }
  | { type: "col"; props: { gap: number }; children: Element[] }
  | { type: "spacer" };

/** A footer; null draws nothing. */
export type UiTree = Element | null;
