// Which notes a person's profile counts as possible conflicts, from the real prompt files: one an agent has
// of its own change and another agent's to the same file, and none of what follows about it.

import fs from "node:fs/promises";
import path from "node:path";
import { expect, test } from "vitest";
import { createNotesForAgents } from "../conflicts/notes-for-agents.js";
import { conflictNotesIn } from "./conflict-note.js";

const real = createNotesForAgents((file) => fs.readFile(path.join(import.meta.dirname, "..", "..", file), "utf8"));
const without = createNotesForAgents(() => Promise.reject(new Error("no file")));
const about = { file: "src/cart.ts", with: { person: "Sam" }, blocks: ["<<<<<<< yours\na\n=======\nb\n>>>>>>> Sam's agent"] };
const OFFICES = "Possible conflict: cart.ts was also edited 1m ago by Sam's lead";

test("the first note of a conflict counts, from the office or from Isoplan's app, with the prompt files or without", async () => {
  for (const notes of [real, without]) {
    const own = { ...about, with: { person: "Sam", own: true as const, title: "Fix the total" } };
    const first = [await notes.found(about), await notes.found(own), await notes.found({ ...about, with: { person: "Sam", closed: true } }), await notes.proposed({ ...about, why: "Yours rounds." }), await notes.merges(OFFICES, about.file), await notes.cantBeOpened(about)];
    expect(first.map(conflictNotesIn)).toEqual(first.map(() => 1));
  }
  expect(conflictNotesIn(`${OFFICES}\n\nCheck it.\n\n${await real.found(about)}`)).toBe(2);
});

test("what follows about the same conflict doesn't, nor the line that starts a turn, nor another agent's words", async () => {
  const after = [await real.found({ ...about, noteCame: true }), await real.leftToPeople({ ...about, why: OFFICES }), await real.agreedButChanged(about), await real.notTaken({ file: about.file, instead: "Fit them." }), await real.startsTurn(about.with), await real.forLead("Fix the total"), "Isoplan: welcome"];
  expect(after.map(conflictNotesIn)).toEqual(after.map(() => 0));
});
