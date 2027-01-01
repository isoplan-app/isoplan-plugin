import { expect, test } from "vitest";
import { conflictNoteText, conflictReport, meterText, noticeText, SEVERITY_METER } from "./conflict-notice.js";

const report = { title: "Cart rounding", severity: "medium" as const, summary: "Both rounded totals; I kept theirs.", with: "Ada", file: "src/cart.ts" };

test("conflict notice: each severity has its meter and colour: low green, medium amber, high red", () => {
  expect([meterText("low"), meterText("medium"), meterText("high")]).toEqual(["▮▯▯ low", "▮▮▯ medium", "▮▮▮ high"]);
  expect([SEVERITY_METER.low.color, SEVERITY_METER.medium.color, SEVERITY_METER.high.color]).toEqual(["#16a34a", "#d97706", "#dc2626"]);
});

test("conflict notice: one that is resolved says so, and one the people should look at doesn't", () => {
  for (const by of ["Ada", "Ada's agent", "Ada’s session"]) {
    expect(noticeText({ ...report, with: by })).toBe(`Conflict resolved with ${by === "Ada" ? "Ada's agent" : by} · Cart rounding`);
    expect(noticeText({ ...report, with: by, severity: "high" })).toBe(`Conflict with ${by} · Cart rounding`);
  }
  for (const own of ['your session "Voucher codes"', "your other session"]) expect(noticeText({ ...report, with: own })).toBe(`Conflict resolved with ${own} · Cart rounding`);
});

test("conflict notice: a report is checked for its lengths, its severity and every field", () => {
  expect(conflictReport(report)).toEqual({ report });
  expect(conflictReport({ ...report, title: "x".repeat(41) })).toEqual({ why: "Give a title of 1 to 40 characters." });
  expect(conflictReport({ ...report, summary: "x".repeat(121) })).toEqual({ why: "Give a summary of 1 to 120 characters." });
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
