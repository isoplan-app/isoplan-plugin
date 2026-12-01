import { expect, test } from "vitest";
import { askOnOfficeSave } from "./approved-list-cue.js";

test("a drive-policy or an expert directory, which may follow a save of the office's repos, asks for its list at once; nothing else does", () => {
  let asked = 0;
  const approved = { ask: async () => (asked++, "listed" as const) };
  askOnOfficeSave({ type: "drive-policy" }, approved);
  askOnOfficeSave({ type: "expert-directory" }, approved);
  expect(asked).toBe(2);
  for (const type of ["drive", "expert-record", "expert-creation-suggestion-dismissals"]) askOnOfficeSave({ type }, approved);
  expect(asked).toBe(2);
});
