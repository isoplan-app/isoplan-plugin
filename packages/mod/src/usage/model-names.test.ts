import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { loadModelNames } from "./model-names.js";

const shipped = path.join(modDir, "usage-model-names.json");
const none = path.join(tempRoot(), "none.json");

test.each([
  ["claude-opus-5-6", "claude-opus-5-6"],
  ["claude-opus-4-5-20251101", "claude-opus-4-5"],
  ["claude-opus-5-6[1m]", "claude-opus-5-6"],
  ["claude-3-5-sonnet-20241022", "claude-3-5-sonnet"],
  ["us.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-sonnet-4-5"],
  ["arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-4-8-v1:0", "claude-opus-4-8"],
  ["claude-haiku-4-5@20251001", "claude-haiku-4-5"],
  ["gpt-5.5-codex", "gpt-5.5-codex"],
  ["GPT-5.6-luna", "gpt-5.6-luna"],
  ["o4-mini", "o4-mini"],
])("%s is known as %s, which stands for itself", async (written, plain) => {
  const names = await loadModelNames(shipped, none, () => {});
  expect(names(written)).toBe(plain);
  expect(names(plain)).toBe(plain);
});

test.each(["acme-claude-opus-5-6", "claude-opus-5-6-acme", "claude-acme-5-6", "gpt-5.5-acme", "acme/gpt-5.5", "arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/acme", "unknown", "constructor", ""])(
  "%j is other",
  async (written) => {
    expect((await loadModelNames(shipped, none, () => {}))(written)).toBe("other");
  },
);

test("a person's own file adds shapes, and one that can't be used leaves the shipped ones", async () => {
  const own = path.join(tempRoot(), "own.json");
  fs.writeFileSync(own, JSON.stringify({ patterns: [{ name: "ours", regex: "gw/(kimi-k\\d)" }] }));
  const names = await loadModelNames(shipped, own, () => {});
  expect([names("gw/kimi-k2"), names("claude-opus-5-6")]).toEqual(["kimi-k2", "claude-opus-5-6"]);
  fs.writeFileSync(own, JSON.stringify({ patterns: [{ regex: "(" }] }));
  const logged: string[] = [];
  expect((await loadModelNames(shipped, own, (l) => logged.push(l)))("claude-opus-5-6")).toBe("claude-opus-5-6");
  expect(logged).toHaveLength(1);
});
