import { expect, test } from "vitest";
import { SourceSchema } from "./facts.js";
import { bareId, leadId, parseSessionId, sessionId, SOURCES } from "./session-id.js";

const ID = "01a2a9ba-c91e-7f31-bdf9-a258ab193c31";

test.each(SOURCES)("a %s session's and its lead's ids are read back as they were made", (source) => {
  expect([sessionId(source, ID), leadId(source, ID)]).toEqual([`${source}:${ID}`, `${source}:${ID}:lead`]);
  expect(parseSessionId(sessionId(source, ID))).toEqual({ source, id: ID, lead: false });
  expect(parseSessionId(leadId(source, ID))).toEqual({ source, id: ID, lead: true });
  expect(bareId(sessionId(source, ID))).toBe(ID);
});

test("an id of no source known here, or with nothing after its source, is read as none and keeps its text as a bare id", () => {
  for (const text of [ID, "grok-build:s1", "codexx:s1", "employee:outreach", ""]) expect([parseSessionId(text), bareId(text)]).toEqual([null, text]);
  for (const text of ["codex:", "claude-code:", "codex::lead"]) expect(parseSessionId(text)).toBe(null);
});

test("only a whole last part :lead names a lead", () => {
  expect(parseSessionId("codex:lead")).toEqual({ source: "codex", id: "lead", lead: false });
  expect(parseSessionId("codex:mislead")).toEqual({ source: "codex", id: "mislead", lead: false });
});

test("the facts take exactly the sources the ids are made for", () => {
  expect(SourceSchema.options).toEqual([...SOURCES]);
});
