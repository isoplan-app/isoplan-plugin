import { expect, test } from "vitest";
import { cutTo, startOf, textWidth } from "./text-width.js";

test("a text's width counts wide letters and emoji as two columns, and marks on a letter as none", () => {
  expect(["Refund…", "日本語", "é", "👩‍💻", "✓ ▮▮▯", "🇬🇧", ""].map(textWidth)).toEqual([7, 6, 1, 2, 5, 2, 0]);
});

test("a text is cut between the characters a person sees, never past the width, with an ellipsis only when cut", () => {
  expect(cutTo("Refund", 6)).toBe("Refund");
  expect(cutTo("Refund button", 7)).toBe("Refund…");
  expect(cutTo("日本語の修正", 6)).toBe("日本…");
  expect(startOf("a👩‍💻b", 2)).toBe("a");
});
