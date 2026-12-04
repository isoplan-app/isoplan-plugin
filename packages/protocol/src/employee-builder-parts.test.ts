import { expect, test } from "vitest";
import { MAX_RUN_MESSAGE_LENGTH, MAX_RUN_RECORD_PIECE_LENGTH, MAX_RUN_RECORD_VALUE_LENGTH, RunRecordValueSchema } from "./employee-builder-parts.js";

test("a message of the family is under the office server's 4 MiB frame, even if every character takes 3 bytes, and a piece of a record fits in one", () => {
  expect(MAX_RUN_MESSAGE_LENGTH * 3).toBeLessThan(4 * 1024 * 1024);
  expect(MAX_RUN_RECORD_PIECE_LENGTH).toBeLessThan(MAX_RUN_MESSAGE_LENGTH);
});

test("a record's value is at most MAX_RUN_RECORD_VALUE_LENGTH characters of JSON", () => {
  const text = (length: number) => "x".repeat(length - 2);
  expect(RunRecordValueSchema.safeParse({ name: "Email", variable: "email", value: text(MAX_RUN_RECORD_VALUE_LENGTH), cut: true }).success).toBe(true);
  const tooLong = RunRecordValueSchema.safeParse({ name: "Email", value: text(MAX_RUN_RECORD_VALUE_LENGTH + 1) });
  expect(tooLong.error?.issues[0]?.path).toEqual(["value"]);
});

test("a withheld value is left out", () => {
  expect(RunRecordValueSchema.safeParse({ name: "Email", withheld: true }).success).toBe(true);
  const withValue = RunRecordValueSchema.safeParse({ name: "Email", value: "Hi Ana", withheld: true });
  expect(withValue.error?.issues[0]?.path).toEqual(["value"]);
});
