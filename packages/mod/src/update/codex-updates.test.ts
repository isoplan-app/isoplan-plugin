import { expect, test, vi } from "vitest";
import { CODEX_IS_STARTING } from "./codex-check.js";
import { keepCodexPluginUpdated } from "./codex-updates.js";
import { START_GAP_MS } from "./update.js";

const HOUR = 3600_000;

/** What the app does over time: each look's gap, with how it answers. */
function app(hours: number, answers: (typeof CODEX_IS_STARTING | { ran: boolean; said: string[] } | Error)[] = []) {
  vi.useFakeTimers();
  const settings = { updateCheckHours: hours, codexOwnUpdateCheckSeconds: 180 };
  const gaps: number[] = [];
  const log: string[] = [];
  keepCodexPluginUpdated({
    claudeDir: "/c",
    config: async () => settings,
    log: (text) => void log.push(text),
    check: async ({ gapMs, ownCheckMs }) => {
      expect(ownCheckMs).toBe(180_000);
      gaps.push(gapMs);
      const answer = answers.shift() ?? { ran: false, said: [] };
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { settings, gaps, log, pass: (minutes: number) => vi.advanceTimersByTimeAsync(minutes * 60_000) };
}

test("the first look is once a Codex opened as the app started has had its time; a check of the last ten minutes will do then, and after that one is made every updateCheckHours, by the clock", async () => {
  // The app starts with the computer, and so may the person's Codex, a moment later: it says in their window that the two met.
  const a = app(6);
  await a.pass(2);
  expect(a.gaps).toEqual([]);
  await a.pass(1);
  expect(a.gaps).toEqual([START_GAP_MS]);
  await a.pass(3);
  // Asked each minute, so a computer that slept checks soon after it wakes.
  expect(a.gaps).toEqual([START_GAP_MS, 6 * HOUR, 6 * HOUR, 6 * HOUR]);
});

test("a check that waits for a Codex that is starting is still the first", async () => {
  const a = app(6, [CODEX_IS_STARTING, CODEX_IS_STARTING]);
  await a.pass(6);
  expect(a.gaps).toEqual([START_GAP_MS, START_GAP_MS, START_GAP_MS, 6 * HOUR]);
  expect(a.log).toEqual([]);
});

test("updateCheckHours 0 turns it off, and another number on again, with no start in between", async () => {
  const a = app(0);
  await a.pass(5);
  expect(a.gaps).toEqual([]);
  a.settings.updateCheckHours = 2;
  await a.pass(2);
  expect(a.gaps).toEqual([START_GAP_MS, 2 * HOUR]);
});

test("what a check said goes to the log, and one that breaks is said once and doesn't end them", async () => {
  const a = app(6, [new Error("no disk"), new Error("no disk"), { ran: true, said: ["one", "two"] }]);
  await a.pass(5);
  expect(a.log).toEqual(["couldn't check for a newer version of the plugin in Codex: no disk", "update check: one", "update check: two"]);
});
