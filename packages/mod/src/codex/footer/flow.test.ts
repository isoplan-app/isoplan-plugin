// Isoplan's part of the footer never takes more rows on a narrow window than it leaves itself, but for
// what the person must see, which is always whole.

import { expect, test } from "vitest";
import { textWidth } from "../../band/text-width.js";
import { flow, rowsOf, together, withLinks, type Piece } from "./flow.js";
import { wordsOf } from "./footer-fixture.js";

const size = { rows: 2, columns: 48 };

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

test("pieces are shown while there is room, one after another, and never past it", () => {
  const texts = ["Acme ✓", "a longer one of several words", "word ".repeat(30).trim(), "short", together("this one stays in one piece")];
  for (let from = 0; from < texts.length; from++)
    for (const canBeCut of [false, true]) {
      const pieces: Piece[] = [...texts.slice(from), ...texts.slice(0, from)].map((text) => ({ text, canBeCut }));
      const { element, shown } = flow(pieces, size);
      expect(shown.length).toBeGreaterThan(0);
      // Without leave to cut the first, it is whole.
      if (canBeCut || pieces[0]!.text !== texts[2]) expect(rowsOf(wordsOf(element).replaceAll("  ", "\u00a0 "), size.columns)).toBeLessThanOrEqual(size.rows);
      else expect(wordsOf(element)).toContain(texts[2]);
    }
});

test("what the person must see is whole whatever is before it, and with nothing to say there is no name either", () => {
  const long = "word ".repeat(40).trim();
  expect(wordsOf(flow([{ text: long, isMust: true }, { text: "extra" }, { text: "1 Take it", isMust: true }], size).element)).toBe(`Isoplan  ${long}  1 Take it`);
  expect(flow([], size).element).toBeNull();
});

test("a piece keeps its start, or its place goes to the next one; one that goes with another goes with it", () => {
  const long: Piece = { text: "Handover from Kim waiting: start a new session in shop to take it", canBeCut: true, keeps: "Handover from Kim waiting" };
  const words = (pieces: Piece[], columns: number) => wordsOf(flow(pieces, { rows: 1, columns }).element);
  expect(words([long, { text: "x" }], 40)).toBe("Isoplan  Handover from Kim waiting: sta…");
  expect(words([long, { text: "with it", goesWithLast: true }, { text: "x" }], 32)).toBe("Isoplan  x");
  expect(words([{ ...long, isMust: true, shorter: "Handover from Kim" }, { text: "with it", goesWithLast: true, isMust: true }], 30)).toBe("Isoplan  Handover from Kim  with it");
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
  const cut = flow([{ text: `see https://a.example/${"x".repeat(200)}`, canBeCut: true }], size).element;
  expect(JSON.stringify(cut)).not.toContain("href");
  expect(textWidth(wordsOf(cut))).toBeLessThanOrEqual(96);
});
