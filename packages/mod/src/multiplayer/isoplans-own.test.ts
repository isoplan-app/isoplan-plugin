// In a session run from the floor, what a turn begins with is all that tells Isoplan's notes from its person's
// words: each note about a conflict, from the real prompt files and without them.

import fs from "node:fs/promises";
import path from "node:path";
import { expect, test } from "vitest";
import { createNotesForAgents } from "../conflicts/notes-for-agents.js";
import { isIsoplansOwn } from "./isoplans-own.js";

const real = createNotesForAgents((file) => fs.readFile(path.join(import.meta.dirname, "..", "..", file), "utf8"));
const without = createNotesForAgents(() => Promise.reject(new Error("no file")));
const about = { file: "src/cart.ts", with: { person: "Sam" }, blocks: ["<<<<<<< yours\na\n=======\nb\n>>>>>>> Sam's agent"] };
const OFFICES = "Possible conflict: cart.ts was also edited 1m ago by Sam's lead";

test("every note about a conflict is Isoplan's own, and what a person writes about one isn't", async () => {
  for (const notes of [real, without]) {
    const all = [await notes.found(about), await notes.found({ ...about, noteCame: true }), await notes.found({ ...about, noMoreRounds: true }), await notes.found({ ...about, with: { person: "Sam", closed: true } }), await notes.proposed({ ...about, why: "Yours rounds." }), await notes.merges(OFFICES, about.file), await notes.leftToPeople(about), await notes.agreedButChanged(about), await notes.cantBeOpened(about), await notes.notTaken({ file: about.file, instead: "Fit them." }), await notes.startsTurn(about.with), await notes.forLead("Fix the total")];
    expect(all.filter((note) => !isIsoplansOwn(note))).toEqual([]);
  }
  for (const words of ["Isoplan has a bug: fix it", "Is there a possible conflict: yes or no?", "fix the cart"]) expect(isIsoplansOwn(words)).toBe(false);
});
