// How many of the kit's files run at a time, on the computers it is run on.

import { expect, test } from "vitest";
import { filesAtATime } from "./at-a-time.js";

const GB = 2 ** 30;

test.each([
  ["a large PC", 32, 64, 8],
  ["a MacBook Air", 8, 16, 4],
  ["a Mac with little memory", 8, 8, 2],
  ["a small virtual machine", 2, 4, 1],
])("%s: as many as it has both cores and memory for", (_, cores, memory, files) => {
  expect(filesAtATime(cores, memory * GB, "")).toBe(files);
});

test("the number a person names goes before that, and what isn't one doesn't count", () => {
  expect(filesAtATime(8, 16 * GB, "1")).toBe(1);
  expect(filesAtATime(8, 16 * GB, "0")).toBe(4);
  expect(filesAtATime(8, 16 * GB, "many")).toBe(4);
});
