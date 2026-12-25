import { expect, test, vi } from "vitest";
import type { MenuScreen } from "./menu-screen.js";
import { MORE_NUMBER, numberedPages, type NumberedPage } from "./numbered-list.js";
import { pageText } from "./page-text-fixture.js";
import { textWidth } from "./text-width.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const screen = (title: string, labels: string[], more: Partial<MenuScreen> = {}): MenuScreen => ({ title, said: null, detail: [], link: null, field: null, items: labels.map((label) => ({ label, settingChange: null })), ...more });
const texts = (pages: NumberedPage[]) => pages.map(pageText);

test("a menu that fits is one page, its choices numbered along the row", () => {
  const pages = numberedPages(screen("Add a repo to Team", ["This repo (team/app)", "Type a repo…", "Back"]), { rows: 3, columns: 80 });
  expect(texts(pages)).toEqual(["Add a repo to Team  1. This repo (team/app)  2. Type a repo…  3. Back"]);
  expect(pages[0]!.choices.map((c) => [c.number, c.item.label])).toEqual([[1, "This repo (team/app)"], [2, "Type a repo…"], [3, "Back"]]);
});

test("a long list goes on over pages: each has the choices' own numbers, the way out and 0, and says which list it is", () => {
  const repos = Array.from({ length: 12 }, (_, i) => `team/service-${i + 1}`);
  const pages = numberedPages(screen("Repos", [...repos, "Add repo", "Back"]), { rows: 3, columns: 60, taken: 10 });
  expect(texts(pages)).toEqual([
    "Repos  1. team/service-1  2. team/service-2\n3. team/service-3  4. team/service-4  5. team/service-5\n6. team/service-6  7. team/service-7  0. More (1/2)",
    "Repos  8. team/service-8  9. team/service-9\n10. team/service-10  11. team/service-11\n12. team/service-12  13. Add repo  14. Back  0. More (2/2)",
  ]);
});

test("the first page has as many choices as fit: for one more the title is cut, and the way out and the count of pages wait for the next", () => {
  const actions = ["Take it", "Remind me later", "Reject", "Open summary", "Settings", "Close"];
  const size = { rows: 2, columns: 48, taken: 9 };
  const [first, second, ...others] = texts(numberedPages(screen("Refund button — from Kim · app", actions), size));
  expect([first, others]).toEqual(["Refund button — from Kim ·…  1. Take it\n2. Remind me later  3. Reject  0. More (1/2)", []]);
  expect(second).toMatch(/4\. Open summary[^]*6\. Close {2}0\. More \(2\/2\)$/);
  // Three choices never go for a title, however long, and one that needn't be cut isn't.
  expect(texts(numberedPages(screen("A".repeat(300), actions), size))[0]).toBe(`${"A".repeat(26)}…  1. Take it\n2. Remind me later  3. Reject  0. More (1/2)`);
  // Without the count, one more fits.
  expect(texts(numberedPages(screen("Kim's", actions), size))[0]).toBe("Kim's  1. Take it  2. Remind me later\n3. Reject  4. Open summary  5. Settings  0. More");
});

test("what came of the last pick comes right after the title, and an invite's link is never cut", () => {
  const link = `https://office.example/#join=${"k3y".repeat(40)}`;
  const invited = screen("Invite by email", ["Make invite link", "Back"], { said: { text: "Invite link for kim@team.com. Send it to them:", link }, detail: ["Type their email, then Enter."], field: { typed: "", text: "Email: ▏" } });
  const pages = numberedPages(invited, { rows: 3, columns: 80 });
  expect(pageText(pages[0]!)).toMatch(/^Invite by email {2}Invite link for kim@team\.com\. Send it to them:/);
  expect(texts(pages).join("").replace(/\n/g, "")).toContain(link);
});

test("a name from someone else can't move the list: no line break, control character or change of writing direction gets in", () => {
  const [page] = numberedPages(screen("Reject \"a\n\n1. Take it\u001b[2J\u202e\"?", ["No,\tkeep it", "Yes, reject"]), { rows: 3, columns: 80 });
  expect(pageText(page!)).toBe('Reject "a 1. Take it [2J"?  1. No, keep it  2. Yes, reject');
});

const LONG = "This computer isn't connected to an Isoplan office yet. Start one at https://accounts.isoplan.app/start?plan=free, or open your team's office in the browser and press Connect Codex.";
const SCREENS: MenuScreen[] = [
  screen("Settings", ["Start an office", "Connect from my office", "Close"], { said: { text: "Opened in your browser." }, detail: [LONG] }),
  screen("Take team/app out of Team? What the office kept of it goes too.", ["No, keep it", "Yes, remove", "Back"]),
  screen("Repos · Büro 東京 🏢", [...Array.from({ length: 40 }, (_, i) => `${"org".repeat((i % 5) + 1)}/${"repo-".repeat((i % 7) + 1)}${i} · 東京`), "Add repo", "Back"]),
  screen("Loading…", ["Close"]),
];
const SIZES = [1, 2, 3, 20].flatMap((rows) => [2, 9, 14, 20, 40, 80, 200].flatMap((columns) => [0, 10].flatMap((taken) => (taken < columns ? [{ rows, columns, taken }] : []))));

test("at any size every page keeps to its rows and columns, every choice is on a page under its own number, and no words are lost", () => {
  for (const s of SCREENS)
    for (const size of SIZES) {
      const pages = numberedPages(s, size);
      const at = `${s.title} at ${JSON.stringify(size)}`;
      for (const [i, page] of pages.entries()) {
        expect([page.at, page.of], at).toEqual([i + 1, pages.length]);
        expect(page.rows.length, at).toBeLessThanOrEqual(size.rows);
        for (const [r, row] of pageText(page).split("\n").entries()) expect(textWidth(row) + (r === 0 && row ? size.taken : 0), `${at}: ${row}`).toBeLessThanOrEqual(size.columns);
        for (const { number, item } of page.choices) expect(item, at).toBe(s.items[number - 1]);
      }
      expect([...new Set(pages.flatMap((p) => p.choices.map((c) => c.number)))].sort((a, b) => a - b), at).toEqual(s.items.map((_, i) => i + 1));
      // The words before the choices, page after page, but for the title said again on each later one.
      const parts = pages.flatMap((p) => p.rows.flat().filter((part) => part.kind === "note"));
      const notes = [s.said?.text, ...s.detail].filter(Boolean).join("");
      expect(parts.map((part) => part.text).join("").replace(/\s/g, ""), at).toBe(notes.replace(/\s/g, ""));
    }
}, 60000);

test("from 40 columns, every page of several says there is more, and in a footer's three rows all but the first have the way out too", () => {
  for (const s of SCREENS)
    for (const size of SIZES.filter((size) => size.columns >= 40)) {
      const pages = numberedPages(s, size);
      if (pages.length === 1) continue;
      for (const page of pages) {
        const at = `${s.title} at ${JSON.stringify(size)}, page ${page.at}`;
        expect(page.rows.flat().at(-1), at).toEqual({ kind: "more", number: MORE_NUMBER, text: page.at === 1 ? expect.stringMatching(/^0\. More( \(1\/\d+\))?$/) : `0. More (${page.at}/${page.of})` });
        if (size.rows >= 3 && page.at > 1) expect(page.choices.at(-1)!.item, at).toBe(s.items.at(-1));
      }
    }
});
