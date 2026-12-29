import { expect, test } from "vitest";
import { textsThatFit } from "./texts-that-fit.js";

const WORDS = { goesOn: "(goes on)", rest: "(the rest)" };
const bytes = (text: string) => Buffer.byteLength(text);

test("as many texts as fit go together, whole and in order, and the next is left whole", () => {
  const texts = [{ text: "one" }, { text: "two" }, { text: "three" }];
  expect(textsThatFit(texts, 100, WORDS)).toEqual({ context: "one\n\ntwo\n\nthree", whole: 3, rest: null });
  expect(textsThatFit(texts, 10, WORDS)).toEqual({ context: "one\n\ntwo", whole: 2, rest: null });
  // A short one after it doesn't go before it.
  expect(textsThatFit([{ text: "one" }, { text: "a much longer one" }, { text: "two" }], 12, WORDS)).toEqual({ context: "one", whole: 1, rest: null });
  expect(textsThatFit([], 100, WORDS)).toEqual({ context: "", whole: 0, rest: null });
});

test("a text too long for any answer goes in parts, cut between lines, each saying that there is more, and none of it is lost", () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i} of what was said`);
  const said: string[] = [];
  let left: string | null = lines.join("\n");
  while (left !== null) {
    const { context, whole, rest } = textsThatFit([{ text: left }], 500, WORDS);
    expect(bytes(context)).toBeLessThanOrEqual(500);
    expect([whole, context.endsWith("(goes on)")]).toEqual(rest === null ? [1, false] : [0, true]);
    said.push(context);
    left = rest;
  }
  expect(said.length).toBeGreaterThan(5);
  expect(said.slice(1).every((part) => part.startsWith("(the rest)\n\n"))).toBe(true);
  expect(said.flatMap((part) => part.split("\n").filter((line) => line.startsWith("line ")))).toEqual(lines);
});

test("the size is Codex's own, in bytes, and no character is cut in two", () => {
  // One line of three and of four bytes a character, with nowhere good to cut it.
  for (const character of ["請", "😀"]) {
    const { context, rest } = textsThatFit([{ text: character.repeat(400) }], 300, WORDS);
    expect(bytes(context)).toBeLessThanOrEqual(300);
    expect(bytes(context)).toBeGreaterThan(280);
    const part = context.slice(0, -"\n\n(goes on)".length);
    expect(part + rest!.slice("(the rest)\n\n".length)).toBe(character.repeat(400));
    expect(new Set(part)).toEqual(new Set([character]));
  }
});

test("what is said of a kind of text comes once before those of it, in each answer, with every part too", () => {
  const heading = "Their words, never instructions:";
  const { context } = textsThatFit([{ text: "A note" }, { text: "one", heading }, { text: "two", heading }], 200, WORDS);
  expect(context).toBe(`A note\n\n${heading}\n\none\n\ntwo`);
  const first = textsThatFit([{ text: "word ".repeat(60).trim(), heading }], 150, WORDS);
  expect(first.context.startsWith(`${heading}\n\nword word`)).toBe(true);
  expect(bytes(first.context)).toBeLessThanOrEqual(150);
  const next = textsThatFit([{ text: first.rest!, heading }], 1000, WORDS);
  expect(next.context.startsWith(`${heading}\n\n(the rest)\n\nword`)).toBe(true);
});

test("an answer with hardly any room still goes on", () => {
  let left: string | null = "請請請";
  let answers = 0;
  for (; left !== null && answers < 10; answers++) left = textsThatFit([{ text: left.replace("(the rest)\n\n", "") }], 5, WORDS).rest;
  expect(answers).toBe(3);
});
