// Which conflicts an agent may not report with conflict_resolved, as it may write the file and the name.

import { expect, test } from "vitest";
import { isBeingSettled } from "./being-settled.js";

const open = [{ path: "C:\\work\\shop\\src\\cart.ts", with: "Sam Reed" }, { path: "C:\\work\\shop\\src\\total.ts", with: 'your session "Fix the total"' }];

test.each([
  ["src/cart.ts", "Sam Reed", true],
  ["cart.ts", "Sam", true],
  ["src/cart.ts", "sam reed's agent", true],
  ["src/cart.ts", undefined, true],
  ["src/cart.ts", " ", true],
  // Another person who changed the same file, and another file.
  ["src/cart.ts", "Alex", false],
  ["src/cart.ts", "Samantha", false],
  ["src/other.ts", "Sam Reed", false],
  ["src/total.ts", 'your session "Fix the total"', true],
  ["src/total.ts", 'your session "Draw the cart"', false],
])("%s with %s", (file, who, is) => {
  expect(isBeingSettled(open, { file, with: who })).toBe(is);
});
