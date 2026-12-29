import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { fakeAccounts } from "../profile/fake-accounts.js";
import { connectProfile, type ConnectProfileOptions } from "../profile/connect-profile.js";
import { profileResultOf, profileResultSentence, type ProfileResult } from "./profile-status.js";
import { runTag } from "./status.js";

const RUN = "0123456789abcdef";
const line = (text: string, run = RUN) => `2026-12-26T10:00:00.000Z ${runTag(run)} ${text}\n`;

// The sentences are read from what connect-profile.ts really logs, so its words can't change without these.
async function resultOf(over: Partial<ConnectProfileOptions>, code?: string) {
  const accounts = await fakeAccounts();
  let log = "";
  await connectProfile(`isoplan://profile?code=${code ?? accounts.code()}`, { claudeDir: tempRoot(), origin: async () => accounts.origin, machine: "ANA-LAPTOP", ask: async () => true, tell: async () => {}, start: async () => true, log: (text) => (log += line(text)), ...over });
  return profileResultOf(log, RUN);
}

test("each way a profile's connect ends is read back as itself", async () => {
  expect(await resultOf({})).toBe("connected");
  expect(await resultOf({ ask: async () => false })).toBe("cancelled");
  expect(await resultOf({ ask: async () => Promise.reject(new Error("no display")) })).toBe("no-window");
  expect(await resultOf({}, "x".repeat(43))).toBe("gone");
  expect(await resultOf({ origin: async () => "http://127.0.0.1:1" })).toBe("unreachable");
  expect(await resultOf({ post: async () => ({ status: 404, body: {} }) })).toBe("outdated");
  expect(await resultOf({ post: async () => ({ status: 500, body: {} }) })).toBe("failed");
});

test("another run's lines are never read, and no sentence holds what the log or accounts said", () => {
  expect(profileResultOf(line("profile connected", "fedcba9876543210"), RUN)).toBeNull();
  const results: (ProfileResult | null)[] = ["connected", "unsaved", "cancelled", "gone", "busy", "unreachable", "no-window", "outdated", "failed", "died", null];
  expect(new Set(results.map(profileResultSentence)).size).toBe(results.length);
});
