// Isoplan's part of the footer takes no more of a narrow window, or of a wider one, than it leaves itself,
// but for what the person must see, which is always whole: Codex cuts the rest at the window's own edge.

import { expect, test } from "vitest";
import { textWidth } from "../../band/text-width.js";
import { flow, rowsOf, together, widerColumns, withLinks, type Piece } from "./flow.js";
import { wordsOf } from "./footer-fixture.js";
import type { Element } from "./ui-tree.js";

const size = { rows: 3, columns: 48 };
const ITEMS: Element[] = [{ type: "text", children: ["the model"] }];
const words = (pieces: Piece[], at = size) => wordsOf(flow(pieces, [], at).tree);
/** The rows Isoplan's text takes at most, and whether Codex's items have a place of their own beside or under it. */
function laidOut(pieces: Piece[], at = size) {
  const { tree } = flow(pieces, ITEMS, at);
  const root = tree as Exclude<typeof tree, null | string>;
  const [isoplans, items] = root.type === "row" ? root.children : [root];
  return { maxLines: (isoplans as { props: { maxLines: number } }).props.maxLines, itemsApart: items !== undefined };
}

test("rows are counted as Codex breaks them", () => {
  const cases: [string, number, number][] = [
    ["one two three", 13, 1],
    ["one two three", 12, 2],
    ["one two", 3, 2],
    [together("one two three"), 13, 1],
    // A word longer than a row starts one of its own.
    [`a ${"x".repeat(25)} b`, 10, 4],
    [`a ${"x".repeat(20)} b`, 10, 4],
  ];
  for (const [text, columns, rows] of cases) expect(rowsOf(text, columns), text).toBe(rows);
});

test("pieces are shown while there is room on both windows, one after another, and the last goes on for Codex to cut", () => {
  const texts = ["Acme ✓", "a longer one of several words", "word ".repeat(60).trim(), "short", together("this one stays in one piece")];
  for (let from = 0; from < texts.length; from++)
    for (const canBeCut of [false, true]) {
      const pieces: Piece[] = [...texts.slice(from), ...texts.slice(0, from)].map((text) => ({ text, canBeCut }));
      const { shown } = flow(pieces, ITEMS, size);
      expect(shown.length).toBeGreaterThan(0);
      const { maxLines, itemsApart } = laidOut(pieces);
      // Without leave to cut the first, it is whole, and the items come after it wherever it ends.
      expect(itemsApart).toBe(canBeCut || pieces[0]!.text !== texts[2]);
      const goesOn = canBeCut && shown.some(({ text }) => text === texts[2]);
      // A row more where the start of it is only there on the narrow window.
      expect(goesOn ? [2, 3] : [4]).toContain(maxLines);
      if (goesOn) expect(shown.at(-1)!.text).toBe(texts[2]);
      else if (itemsApart)
        for (const [columns, rows] of [[size.columns, size.rows], [widerColumns(size), size.rows - 1]] as const) expect(rowsOf(words(pieces).replaceAll("  ", "\u00a0 "), columns)).toBeLessThanOrEqual(rows);
    }
});

test("what the person must see is whole whatever is before it, and with nothing to say there is no name either", () => {
  const long = "word ".repeat(60).trim();
  expect(words([{ text: long, isMust: true }, { text: "extra" }, { text: "1 Take it", isMust: true }])).toBe(`Isoplan  ${long}  1 Take it`);
  expect(words([])).toBe("");
  expect(wordsOf(flow([], ITEMS, size).tree)).toBe("the model");
});

test("what must be seen takes the items' row before it is said in fewer words, and the items come after it then", () => {
  const long: Piece = { text: "word ".repeat(36).trim(), shorter: "fewer", isMust: true };
  expect(words([long])).toBe(`Isoplan  ${long.text}`);
  expect(laidOut([long])).toEqual({ maxLines: 4, itemsApart: false });
  expect(words([{ ...long, text: "word ".repeat(50).trim() }])).toBe("Isoplan  fewer");
  // There they may be parted at a space, as Codex would else part them at a hyphen: "GPT-", then "6 Sol medium".
  const model: Element[] = [{ type: "text", children: [together("GPT-6 Sol medium")] }];
  expect(JSON.stringify(flow([long], model, size).tree)).toContain("GPT-6 Sol medium");
  expect(JSON.stringify(flow([{ text: "short" }], model, size).tree)).toContain(together("GPT-6 Sol medium"));
  // The same words, where nobody has to see them, leave the items their row.
  expect(laidOut([{ text: long.text, canBeCut: true }])).toEqual({ maxLines: 2, itemsApart: true });
});

test("a piece keeps its start, or its place goes to the next one", () => {
  const long: Piece = { text: "Handover from Kim waiting: start a new session in shop to take it", canBeCut: true, keeps: "Handover from Kim waiting" };
  const inOne = (columns: number) => ({ rows: 1, columns });
  // The last one is Codex's to cut; before another that must be seen, it is cut here.
  expect(words([long], inOne(40))).toBe(`Isoplan  ${long.text}`);
  expect(words([long, { text: "x", isMust: true }], inOne(40))).toBe("Isoplan  Handover from Kim waiting:…  x");
  expect(words([long, { text: "x" }], inOne(32))).toBe("Isoplan  x");
  // On the narrow window too its start is there to read, if that takes a row more.
  expect(laidOut([{ text: "one two three four five six seven eight", isMust: true }, { ...long, keeps: `${long.keeps}: start a new session in shop` }], { rows: 3, columns: 36 }).maxLines).toBe(3);
});

test("an address in a text is a link that shows it, without the sentence around it", () => {
  expect(withLinks("start at https://a.example/start?plan=free, or open http://b.example/x.")).toEqual([
    "start at ",
    { type: "link", props: { href: "https://a.example/start?plan=free" }, children: ["https://a.example/start?plan=free"] },
    ", or open ",
    { type: "link", props: { href: "http://b.example/x" }, children: ["http://b.example/x"] },
    ".",
  ]);
  expect(withLinks("wss://a.example isn't one")).toEqual(["wss://a.example isn't one"]);
  // One that is cut short leads nowhere, so it is no link.
  const cut = flow([{ text: `see https://a.example/${"x".repeat(200)}`, canBeCut: true }, { text: "1 Take it", isMust: true }], [], size).tree;
  expect(JSON.stringify(cut)).not.toContain("href");
  expect(textWidth(wordsOf(cut))).toBeLessThanOrEqual(144);
});
