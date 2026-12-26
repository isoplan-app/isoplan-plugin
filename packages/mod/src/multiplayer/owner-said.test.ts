import { expect, test } from "vitest";
import type { Spoken } from "./conversation.js";
import { ownerSaid } from "./owner-said.js";

const AT = "2026-12-25T12:00:00.000Z";
const say = (from: Spoken["from"], text: string, ms = 1000, own?: string): Spoken => ({ id: text, from, text, at: new Date(Date.parse(AT) + ms).toISOString(), ...(own && { own }) });

test("only words the owner themselves said, from a minute before the message on, count; letter case and white space don't matter", () => {
  const said = [say("owner", "Yes,  go with\nSam please"), say("agent", "Shall I drop the table?"), say("owner", "Keep it?\nNo", 2000, "No")];
  expect(ownerSaid(said, "go with sam", AT)).toBe(true);
  expect(ownerSaid(said, "drop the table", AT)).toBe(false);
  // The agent's question, repeated beside the answer, isn't the owner's.
  expect(ownerSaid(said, "Keep it", AT)).toBe(false);
  expect(ownerSaid(said, "no", AT)).toBe(true);
  expect(ownerSaid(said, "  ", AT)).toBe(false);
  expect(ownerSaid([say("owner", "go with sam", -60000)], "go with sam", AT)).toBe(true);
  expect(ownerSaid([say("owner", "go with sam", -60001)], "go with sam", AT)).toBe(false);
});

test("they are whole words, and one or two of them must be all that was typed, or an answer in the dialog: a piece of another message is never the owner's choice", () => {
  const typed = (text: string, words: string) => ownerSaid([say("owner", text)], words, AT);
  for (const [text, words] of [["now run the tests", "no"], ["look at the token file", "ok"], ["ok, now run the tests", "ok"], ["the cargo with Sam's limits", "go with sam"], ["go with Sammy please", "go with sam"]] as const) expect(typed(text, words), `${words} in ${text}`).toBe(false);
  for (const [text, words] of [["No.", "no"], ["ok", "OK!"], ["go with Sam", "go with sam"], ["I'd say: go with Sam. Then test it", "go with Sam."], ["\u{1F44D}", "\u{1F44D}"], ["trag\u00e9die, on garde la limite", "on garde la limite"]] as const) expect(typed(text, words), `${words} in ${text}`).toBe(true);
  // Picked, with a note beside it: each is an answer.
  const answered = [say("owner", "Which?\nKeep it\nbut show cents", 1000, "Keep it\nbut show cents")];
  for (const words of ["keep it", "but show cents", "Keep it but show cents"]) expect(ownerSaid(answered, words, AT), words).toBe(true);
  for (const words of ["show cents", "keep", "which?"]) expect(ownerSaid(answered, words, AT), words).toBe(false);
});
