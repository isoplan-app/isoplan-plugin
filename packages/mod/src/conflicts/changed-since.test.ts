// What was found of two changes holds for the two files as they were read (isoplan-app#490): a formatter
// rewrites a file after its agent's edit, an edit is approved late, a person changes it by hand. No office
// hears of any of that, so the app whose file it is says so, and nobody goes on being told what isn't so.

import { expect, test, vi } from "vitest";
import { comparisons } from "./fixture.js";
import { kimAndSam, merges, until, type Session } from "./two-sessions.js";

vi.setConfig({ testTimeout: 60_000 });

const proposal = { outcome: "propose", file: "src/cart.ts", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding.", why: "Yours rounds; I kept that, and the discount." };
const note = (s: Session) => s.lines.some((l) => l.type === "conflict-note");
const notice = (s: Session) => s.lines.some((l) => l.type === "conflict-notice");
/** As the next pass over the session, which comes about once a second, whatever the agent does. */
const pass = (s: Session) => s.edited();

/** Kim's change on line 5 and Sam's on line 15, which git can merge, and Kim's agent is told so. */
async function mergeable(o: Parameters<typeof kimAndSam>[0] = {}) {
  const all = await kimAndSam(o);
  await all.sam.edited("line 15\n", "sam's 15\n");
  await all.kim.edited("line 5\n", "kim's 5\n");
  const id = all.office.opens(all.kim, all.sam);
  return { ...all, id };
}

test("a file changed while the two were compared, with no edit that says so: they are compared again as the file is now", async () => {
  let kims: Session | undefined;
  const real = comparisons();
  let formatted = false;
  const { office, kim } = await mergeable({
    // A formatter runs just as Sam's app compares.
    sam: { comparisons: { ...real, under: (exchange) => ({ ...real.under(exchange), compare: async (...args) => (formatted || kims!.clone.change("line 15\n", "kim's formatter's 15\n"), (formatted = true), real.under(exchange).compare(...args)) }) } },
  });
  kims = kim;
  await until(() => note(kim), "a note");
  const [text] = await kim.given();
  expect(text).toMatch(/git can't merge the two/);
  expect(text).toContain("kim's formatter's 15\n=======\nsam's 15\n");
  // Each time with a key of its own, and then the file in numbers.
  const checks = office.got.filter((m) => m.type === "conflict-check");
  expect(checks.map((m) => !!m.numbers)).toEqual([false, true, false, true]);
  expect(new Set(checks.map((m) => m.publicKey)).size).toBe(2);
});

test("the same on the side that answers", async () => {
  let sams: Session | undefined;
  const real = comparisons();
  let formatted = false;
  const { sam, kim } = await mergeable({
    sam: {
      comparisons: {
        ...real,
        under: (exchange) => ({
          ...real.under(exchange),
          async compare(...args) {
            const compared = await real.under(exchange).compare(...args);
            if (!formatted) sams!.clone.change("line 5\n", "sam's formatter's 5\n");
            formatted = true;
            return compared;
          },
        }),
      },
    },
  });
  sams = sam;
  await until(() => note(kim), "a note");
  expect((await kim.given())[0]).toContain("kim's 5\n=======\nsam's formatter's 5\n");
});

test("a file changed after that: its app says so to the office, once, on either side", async () => {
  const { office, kim, sam, id } = await mergeable();
  await until(() => note(kim), "the note");
  const said = () => office.got.filter((m) => (m.type as string) === "conflict-changed").map(({ from, id }) => [from, id]);
  for (const s of [kim, sam]) await pass(s);
  expect(said()).toEqual([]);
  sam.clone.change("line 5\n", "sam's formatter's 5\n");
  for (const s of [kim, sam, sam]) await pass(s);
  expect(said()).toEqual([[sam.session, id]]);
  kim.clone.change("line 1\n", "kim's 1\n");
  for (const s of [kim, sam]) await pass(s);
  expect(said()).toEqual([[sam.session, id], [kim.session, id]]);
});

test("both files have the agreed lines, and the rest of them doesn't fit together: nobody reads that it is resolved", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the conflict's note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  // While they agree on line 5, both change line 15.
  kim.clone.change("line 15\n", "kim's 15\n");
  sam.clone.change("line 15\n", "sam's 15\n");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => office.state !== "agreed" && office.state !== "proposed", "the end of it");
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect([notice(kim), notice(sam)]).toEqual([false, false]);
  expect(merges(kim.clone, sam.clone).clean).toBe(false);
});
