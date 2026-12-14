import { expect, test } from "vitest";
import { conflictNoteText, conflictReport, meterText, SEVERITY_METER } from "./conflict-notice.js";

const report = { title: "Cart rounding", severity: "medium", summary: "Both rounded totals; I kept theirs.", with: "Ada", file: "src/cart.ts" };

test("conflict notice: each severity has its meter and colour: low green, medium amber, high red", () => {
  expect([meterText("low"), meterText("medium"), meterText("high")]).toEqual(["▮▯▯ low", "▮▮▯ medium", "▮▮▮ high"]);
  expect([SEVERITY_METER.low.color, SEVERITY_METER.medium.color, SEVERITY_METER.high.color]).toEqual(["#4ade80", "#fbbf24", "#f87171"]);
});

test("conflict notice: a report is checked for its lengths, its severity and every field", () => {
  expect(conflictReport(report)).toEqual({ report });
  expect(conflictReport({ ...report, title: "x".repeat(41) })).toEqual({ why: "Give a title of 1 to 40 characters." });
  expect(conflictReport({ ...report, summary: "x".repeat(301) })).toEqual({ why: "Give a summary of 1 to 300 characters." });
  expect(conflictReport({ ...report, severity: "critical" })).toEqual({ why: "Set severity to one of low, medium, high." });
  expect(conflictReport({ ...report, with: " " })).toEqual({ why: "Give the other person's name as `with`." });
  expect(conflictReport({ ...report, file: undefined })).toEqual({ why: "Give the file's path as `file`." });
});

test("conflict notice: the note is the office's text cut to its limit, then the instructions whole", () => {
  const instructions = "Check it in git.\n".repeat(100);
  expect(conflictNoteText("Ada's agent edited a.md.", instructions, 1000)).toBe(`Ada's agent edited a.md.\n\n${instructions.trim()}`);
  expect(conflictNoteText("x".repeat(5000), instructions, 1000)).toBe(`${"x".repeat(999)}…\n\n${instructions.trim()}`);
  expect(conflictNoteText("Ada's agent edited a.md.", undefined, 1000)).toBe("Ada's agent edited a.md.");
});
