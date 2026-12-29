import fs from "node:fs";
import type { MultiplayerSaid } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createHeard, HELD_CHARS, HELD_MAX } from "./heard.js";
import type { MultiplayerHeardLine } from "./lines.js";

const at = (n: number) => new Date(Date.parse("2026-12-25T12:00:00Z") + n * 1000).toISOString();
const say = (n: number, text = `t${n}`, id = `s${n}`): MultiplayerSaid => ({ id, from: "owner", at: at(n), text });
const heardMessage = (said: MultiplayerSaid[], more = {}) => ({ type: "multiplayer-heard" as const, v: 1 as const, multiplayer: "mp-1", said, ...more });

function open() {
  const heard = createHeard({ server: "ws://o", multiplayer: "mp-1", dir: tempRoot() });
  const lines: MultiplayerHeardLine[] = [];
  heard.hooked((line) => void lines.push(line));
  const take = (line: MultiplayerHeardLine, until: string) => fs.writeFileSync(line.file, JSON.stringify({ until }));
  return { heard, lines, take, waiting: () => heard.waiting().map((s) => s.id) };
}

test("each message reaches the hooks module once, and waits until its module says it went in", async () => {
  const { heard, lines, take, waiting } = open();
  heard.came(heardMessage([say(1), say(2)]));
  heard.came(heardMessage([say(2), say(3)]));
  expect(lines.map((l) => l.said.map((s) => s.id))).toEqual([["s1", "s2"], ["s3"]]);
  expect(await heard.taken()).toBeNull();
  take(lines[0]!, "s2");
  expect(await heard.taken()).toBe(at(2));
  expect(waiting()).toEqual(["s3"]);
  expect(await heard.taken()).toBeNull();
  // One the owner's computer passes on again after it was taken stays taken.
  heard.came(heardMessage([say(1), say(3)]));
  expect(waiting()).toEqual(["s3"]);
});

test("a hooks module that connects again is sent what isn't taken, and nothing that is", async () => {
  const { heard, lines, take } = open();
  heard.came(heardMessage([say(1), say(2)], { missed: true }));
  take(lines[0]!, "s1");
  await heard.taken();
  heard.hooked(null);
  heard.came(heardMessage([say(3)]));
  const again: MultiplayerHeardLine[] = [];
  heard.hooked((line) => void again.push(line));
  expect(again.map((l) => l.said.map((s) => s.id))).toEqual([["s2", "s3"]]);
  // The old module's word still counts.
  take(again[0]!, "s3");
  expect(await heard.taken()).toBe(at(3));
});

test("the office is never told a time that would lose one still waiting with the same time", async () => {
  const { heard, lines, take } = open();
  heard.came(heardMessage([say(1), say(2, "x", "a"), say(2, "y", "b")]));
  take(lines[0]!, "a");
  expect(await heard.taken()).toBe(at(1));
  heard.hooked(null);
  heard.hooked((line) => void lines.push(line));
  take(lines.at(-1)!, "b");
  expect(await heard.taken()).toBe(at(2));
});

test("past the most messages or characters the oldest go, and the agent is told some didn't come", () => {
  const { heard, lines, waiting } = open();
  heard.came(heardMessage(Array.from({ length: 50 }, (_, i) => say(i))));
  for (let k = 1; k < 5; k++) heard.came(heardMessage(Array.from({ length: 50 }, (_, i) => say(k * 50 + i))));
  expect(waiting()).toHaveLength(HELD_MAX);
  expect(waiting()[0]).toBe("s50");
  expect(lines.map((l) => !!l.missed)).toEqual([false, false, false, false, true]);
  heard.came(heardMessage([say(900, "z".repeat(HELD_CHARS))]));
  expect(waiting()).toEqual(["s900"]);
});

test("where this app gives it to the agent itself, each message counts as it goes in, with no file between", async () => {
  const { heard, waiting } = open();
  heard.came(heardMessage([say(1), say(2), say(3)]));
  expect(heard.had("s1")).toBe(at(1));
  expect(waiting()).toEqual(["s2", "s3"]);
  // Told again, and one that isn't held any more.
  expect([heard.had("s1"), heard.had("gone")]).toEqual([null, null]);
  expect(heard.had("s3")).toBe(at(3));
  expect(waiting()).toEqual([]);
});
