import { expect, test } from "vitest";
import { isReportedSession, namedSession, type ReportedSessionOptions } from "./reported-session.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const lead = (hoursAgo: number, cwd = "/w/shop") => ({ cwd, lastActive: NOW - hoursAgo * HOUR });

/** The runner's own words on session t1, which is reported unless `more` says otherwise. */
const reported = (session: string, last = lead(1), more: Partial<ReportedSessionOptions> = {}) =>
  isReportedSession(session, last, {
    heldOff: () => false,
    isIsoplans: () => false,
    mayAsk: () => "while recent",
    askableUntil: () => null,
    config: async () => ({ lightsOffHours: 24, idleMinutes: 30, handoverAskableDays: 7 }),
    isTaken: async (cwd) => cwd === "/w/shop",
    now: () => NOW,
    ...more,
  });

// A Codex session's asks and briefs were refused as "this machine doesn't report that session" while only claude-code: ids were read.
test.each(["codex:t1", "claude-code:t1"])("%s is answered for while it is reported here: in a repo the office takes, inside its askable window, and not held off or one of Isoplan's own", async (session) => {
  expect(await reported(session)).toBe(true);
  expect(await reported(session, lead(1, "/w/other"))).toBe(false);
  expect(await reported(session, lead(25))).toBe(false);
  // Each is asked by the session's bare id.
  expect(await reported(session, lead(1), { heldOff: (id) => id === "t1" })).toBe(false);
  expect(await reported(session, lead(1), { isIsoplans: (id) => id === "t1" })).toBe(false);
});

test("a Claude Code session in a multiplayer session is answered for to that one's office alone, however long ago it was active", async () => {
  expect(await reported("claude-code:t1", lead(1), { mayAsk: (id) => (id === "t1" ? "no" : "while recent") })).toBe(false);
  expect(await reported("claude-code:t1", lead(100), { mayAsk: () => "any time" })).toBe(true);
  expect(await reported("claude-code:t1", lead(100, "/w/other"), { mayAsk: () => "any time" })).toBe(false);
});

// With more than one office and a damaged record of the sessions in one, it is "no" for every session it doesn't know.
test("a Codex session, which is never in a multiplayer session, is answered for whatever the record of those says", async () => {
  expect(await reported("codex:t1", lead(1), { mayAsk: () => "no" })).toBe(true);
  expect(await reported("codex:t1", lead(100), { mayAsk: () => "any time" })).toBe(false);
});

test("a Codex session that handed work over stays askable past its window until its handover's time is up", async () => {
  const until = (end: number) => ({ askableUntil: (id: string, days: number) => (id === "t1" && days === 7 ? end : null) });
  expect(await reported("codex:t1", lead(100), until(Infinity))).toBe(true);
  expect(await reported("codex:t1", lead(100), until(NOW + 1))).toBe(true);
  expect(await reported("codex:t1", lead(100), until(NOW - 1))).toBe(false);
});

test("only a session of a known source with a plain name is named: never an agent's id, or one that would read as an option or a path", async () => {
  expect(namedSession("codex:t1")).toEqual({ source: "codex", id: "t1" });
  for (const bad of ["t1", "grok-build:t1", "codex:", "codex:t1:lead", "codex:-c", "codex:--last", "codex:a/b", "codex:..\\b"]) {
    expect(namedSession(bad)).toBeNull();
    expect(await reported(bad)).toBe(false);
  }
});
