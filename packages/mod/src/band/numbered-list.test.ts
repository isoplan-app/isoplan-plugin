import { expect, test } from "vitest";
import type { MenuItem } from "./menu-screen.js";
import { choiceOf, nameAndRest, numberedChoices, oneLine, pagesOf, pageTurner } from "./numbered-list.js";
import { textWidth } from "./text-width.js";

const list = (...labels: string[]): { items: MenuItem[] } => ({ items: labels.map((label) => ({ label, settingChange: null })) });

test("0 is the way out, the screen's last choice, and the others count from 1 in their order; each number picks what it stands at", () => {
  const repos = list("This repo (team/app)", "Type a repo…", "Back");
  const choices = numberedChoices(repos);
  expect(choices.map(({ text }) => text)).toEqual(["0. Back", "1. This repo (team/app)", "2. Type a repo…"]);
  for (const { number, text } of choices) expect(text).toBe(`${number}. ${choiceOf(repos, number)!.label}`);
  for (const none of [3, 99]) expect(choiceOf(repos, none)).toBeUndefined();
  // A screen with nothing but its way out.
  expect(numberedChoices(list("Close")).map(({ text }) => text)).toEqual(["0. Close"]);
  expect(choiceOf(list("Close"), 1)).toBeUndefined();
});

test("what turns the page has the number after the last choice, which no choice has", () => {
  const people = list(...Array.from({ length: 6 }, (_, i) => `person ${i}`), "Back");
  expect([1, 2, 3].map((at) => pageTurner(people, at, 3).text)).toEqual(["7. Next", "7. Next", "7. First"]);
  expect(choiceOf(people, pageTurner(people, 1, 3).number)).toBeUndefined();
});

const LISTS = [
  list(...["ana", "bo", "lee", "mo"].map((name) => `${name}@team.example · member · new`), "Back"),
  list(...Array.from({ length: 40 }, (_, i) => `${"org".repeat((i % 5) + 1)}/${"repo-".repeat((i % 7) + 1)}${i} · Büro 東京`), "Add repo", "Back"),
  list("Close"),
];

test("a page has as many choices as are whole on a wide window and named on a narrow one, each on one page and in order", () => {
  for (const one of LISTS)
    for (const rows of [1, 2, 3])
      for (const [columns, narrowColumns] of [[72, 48], [96, 48], [40, 20], [10, 5]] as const) {
        const choices = numberedChoices(one).slice(1);
        const pages = pagesOf(choices, { rows, columns, narrowColumns, gap: 2 });
        expect(pages.flat(2)).toEqual(choices);
        for (const page of pages) expect(page.length).toBeLessThanOrEqual(rows);
        for (const [i, row] of pages.flat().entries()) {
          const width = (texts: string[]) => texts.reduce((sum, text) => sum + 2 + textWidth(text), -2);
          // One longer than a row has one of its own.
          if (row.length > 1) {
            expect(width(row.map(({ text }) => text))).toBeLessThanOrEqual(columns);
            expect(width(row.map(({ text }) => nameAndRest(text)[0]))).toBeLessThanOrEqual(narrowColumns);
          }
          // None is left with room for the next one's.
          const next = pages.flat()[i + 1]?.[0];
          if (next) expect(width([...row, next].map(({ text }) => text)) > columns || width([...row, next].map(({ text }) => nameAndRest(text)[0] + (nameAndRest(text)[1] && "…"))) > narrowColumns).toBe(true);
        }
      }
});

test("a name from someone else can't move the list: no line break, control character or change of writing direction gets in", () => {
  expect(numberedChoices(list("kim\n2. Yes, remove\u001b[2J\u202e", "Back"))[1]!.text).toBe("1. kim 2. Yes, remove [2J");
  expect(oneLine(' Reject "a\n\n1. Take it"? ')).toBe('Reject "a 1. Take it"?');
});
