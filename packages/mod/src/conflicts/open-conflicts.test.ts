// Which conflict an agent means by the file it names, and one thing at a time about each.

import { expect, test } from "vitest";
import { namesFile } from "./names-file.js";
import { createOpenConflicts, type OpenConflict } from "./open-conflicts.js";

const one = (o: Partial<OpenConflict> = {}): OpenConflict => ({ server: "https://a.example", id: "cf-1", agent: "claude-code:kim:lead", path: "C:/work/shop/src/cart.ts", file: "src/cart.ts", with: { session: "claude-code:sam", person: "Sam" }, state: "touches", round: 0, revision: 0, noMoreRounds: false, places: null, proposed: null, unanswered: false, comparing: null, ...o });

test.each([
  ["C:/work/shop/src/cart.ts", true],
  ["C:\\work\\shop\\src\\cart.ts", true],
  ["src/cart.ts", true],
  ["./src/cart.ts", true],
  ["src\\cart.ts", true],
  ["cart.ts", true],
  ["art.ts", false],
  ["other/cart.ts", false],
  ["", false],
])("the file named %j", (named, is) => {
  expect(namesFile("C:\\work\\shop\\src\\cart.ts", named)).toBe(is);
});

test("an agent can speak of one the two are known to have, until it is over", () => {
  const open = createOpenConflicts();
  for (const [state, is] of [["comparing", false], ["touches", true], ["proposed", true], ["no-answer", true], ["agreed", true], ["resolved", false], ["for-people", false]] as const) {
    open.set(one({ state }));
    expect([state, open.inFile("src/cart.ts") !== null, open.files().length === 1]).toEqual([state, is, is]);
  }
});

test("of two in one file it is the newest, and one whose place isn't known goes by its name", () => {
  const open = createOpenConflicts();
  open.set(one());
  open.set(one({ id: "cf-2" }));
  expect(open.inFile("cart.ts")?.id).toBe("cf-2");
  open.set(one({ id: "cf-3", path: null, file: "total.ts" }));
  expect(open.inFile("src/total.ts")).toBe(null);
  expect(open.inFile("total.ts")?.id).toBe("cf-3");
});

test("what is done about one conflict waits for what was begun before it, failed or not", async () => {
  const open = createOpenConflicts();
  const done: string[] = [];
  const slow = open.inTurn("cf-1", () => new Promise<void>((resolve) => setTimeout(() => (done.push("first"), resolve()), 30)));
  const failing = open.inTurn("cf-1", () => Promise.reject(new Error("no")));
  const last = open.inTurn("cf-1", async () => void done.push("last"));
  await open.inTurn("cf-2", async () => void done.push("other"));
  await slow;
  await expect(failing).rejects.toThrow("no");
  await last;
  expect(done).toEqual(["other", "first", "last"]);
});
