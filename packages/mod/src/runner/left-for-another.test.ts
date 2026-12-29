// Which session was left for a new one in the same window, from their footers and what the new one says of itself.

import { expect, test } from "vitest";
import { createLeftForAnother } from "./left-for-another.js";

const TIMES = { footerSilentSeconds: 1.5, sameWindowSeconds: 3 };

/** Windows that each show a session, whose footers are read once a second. */
function windows(first: Record<string, string>) {
  let time = 1_000_000;
  const shows = new Map(Object.entries(first));
  const left = createLeftForAnother({ now: () => time });
  const isLeft = () => ["s1", "s2", "s3", "s4"].filter((session) => left.isLeft(session, TIMES));
  return {
    isLeft,
    show: (window: string, session: string | null) => void (session ? shows.set(window, session) : shows.delete(window)),
    prompt: (session: string, source = "startup") => left.began(session, source),
    tookPlaceOf: (session: string) => left.tookPlaceOf(session, TIMES),
    undecidedFor: () => left.undecidedFor(TIMES),
    pass(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        for (const session of shows.values()) left.read(session, time, TIMES);
        time += 1000;
      }
    },
  };
}

test.each(["startup", "clear", "resume"])("the session whose place another took is left, once that one's first prompt says it is a %s", (source) => {
  const w = windows({ a: "s1", b: "s2" });
  w.pass(5);
  w.show("a", "s3");
  w.pass(20);
  expect(w.isLeft()).toEqual([]);
  w.prompt("s3", source);
  expect([w.isLeft(), w.undecidedFor()]).toEqual([["s1"], 0]);
  expect(["s1", "s2", "s3"].map(w.tookPlaceOf)).toEqual([null, null, "s1"]);
  // Its person goes back to it.
  w.show("a", "s1");
  w.pass(1);
  expect(w.isLeft()).toEqual([]);
});

test("a side chat beside a session doesn't make it one that was left, nor does the same session after a compaction", () => {
  const w = windows({ a: "s1" });
  w.pass(5);
  w.show("a", "s3");
  w.pass(3);
  w.prompt("s3", "fork");
  w.pass(3);
  w.prompt("s3", "compact");
  w.pass(3);
  expect(w.isLeft()).toEqual([]);
});

test("a second window opened beside one that is open leaves nobody's session, however soon its first prompt comes", () => {
  const w = windows({ a: "s1" });
  w.pass(5);
  w.show("b", "s2");
  // As after `codex "Fix the cart"`: the first window's footer wasn't read again yet.
  w.show("a", null);
  w.pass(1);
  w.prompt("s2");
  expect(w.isLeft()).toEqual([]);
  expect(w.undecidedFor()).toBe(500);
  w.show("a", "s1");
  w.pass(3);
  expect([w.isLeft(), w.undecidedFor()]).toEqual([[], 0]);
});

test("one that wasn't on the screen before the new one came isn't left for it", () => {
  const w = windows({ a: "s1", b: "s2" });
  w.pass(5);
  // Its window shows something else, and a new session opens in the other one.
  w.show("a", null);
  w.pass(10);
  w.show("b", "s3");
  w.pass(3);
  w.prompt("s3");
  expect(w.isLeft()).toEqual(["s2"]);
});
