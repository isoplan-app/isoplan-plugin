// Lines that are part of a secret which begins, or ends, outside them (isoplan-app#490).

import { expect, test } from "vitest";
import type { Pattern } from "../runner/scan.js";
import { linesAt, placesInFile, withLinesAt } from "./lines-at-places.js";
import { around, secretNear } from "./secret-near.js";

const PATTERNS: Pattern[] = [
  { name: "private key", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "named value", regex: /key:\s*"\w+"/ },
];
const near = (text: string, from: number, count: number) => secretNear([around(text, [{ from, count }])], PATTERNS);

const FILE = ["one", "-----BEGIN PRIVATE KEY-----", "MIIE", "q83v", "-----END PRIVATE KEY-----", "six", "key:", '  "a1b2"', "nine", ""].join("\n");

test("a private key is a secret from its first line to its last, and a match from its first character to its last", () => {
  expect(Array.from({ length: 9 }, (_, n) => near(FILE, n + 1, 1))).toEqual([null, "private key", "private key", "private key", "private key", null, "named value", "named value", null]);
});

test("a place with no lines left counts inside a secret and not beside one, and a key whose last line is gone goes on", () => {
  expect([near(FILE, 1, 0), near(FILE, 3, 0), near(FILE, 9, 0)]).toEqual([null, "private key", null]);
  expect(near(FILE.replace("q83v\n-----END PRIVATE KEY-----\n", ""), 5, 1)).toBe("private key");
});

test("any of the texts, and all of them while the patterns can't be read", () => {
  expect(secretNear([around("one\n", [{ from: 1, count: 1 }]), around(FILE, [{ from: 3, count: 1 }])], PATTERNS)).toBe("private key");
  expect(secretNear([], null)).toMatch(/unreadable patterns/);
});

test("places of a version are found in the file that its changes made of it", () => {
  const version = Array.from({ length: 12 }, (_, n) => `${n + 1}\n`).join("");
  const changes = [
    { from: 2, count: 0, lines: "in\nin too\n" },
    { from: 5, count: 2, lines: "" },
    { from: 9, count: 1, lines: "nine\nand more\n" },
  ];
  const file = withLinesAt(version, changes)!;
  for (const places of [[{ from: 2, count: 1 }], [{ from: 5, count: 1 }], [{ from: 8, count: 1 }], [{ from: 11, count: 2 }], [{ from: 1, count: 1 }, { from: 9, count: 1 }, { from: 12, count: 0 }]]) {
    const held = linesAt(version, changes, places);
    const { text, at } = around(file, placesInFile(changes, held));
    expect(at.map(([from, to]) => text.slice(from, to))).toEqual(held.map(({ lines }) => lines));
  }
});
