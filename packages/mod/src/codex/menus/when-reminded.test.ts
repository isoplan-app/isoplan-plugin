import { expect, test } from "vitest";
import { whenText } from "./when-reminded.js";

const time = (at: Date) => at.toLocaleTimeString([], { timeStyle: "short" });
const text = (at: Date, now: Date) => whenText(at.getTime(), now.getTime());

test("a time today without its day or its seconds, one tomorrow as that, and any other with its day", () => {
  const now = new Date(2026, 11, 29, 2, 34, 43);
  const soon = new Date(2026, 11, 29, 3, 34, 43);
  expect(text(soon, now)).toBe(`at ${time(soon)}`);
  expect(text(soon, now)).toMatch(/^at 0?3:34( AM)?$/i);
  const morning = new Date(2026, 11, 30, 9);
  expect(text(morning, now)).toBe(`tomorrow at ${time(morning)}`);
  const late = new Date(2026, 11, 31, 0, 10);
  expect(text(late, new Date(2026, 11, 30, 23, 55))).toBe(`tomorrow at ${time(late)}`);
  const friday = new Date(2027, 0, 1, 9);
  expect(text(friday, now)).toMatch(/^on .*1.* at /);
});
