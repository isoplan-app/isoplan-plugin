import { expect, test } from "vitest";
import { joinReporting } from "./joined-reporting.js";
import type { Reporting } from "./reporting.js";

test("each session is ended, held off and reported again by the part that reports it, and both parts' sessions are listed", async () => {
  const asked: string[] = [];
  const part = (name: string, session: string): Reporting => ({
    heldOff: (id) => (asked.push(`${name} heldOff ${id}`), name === "claude"),
    reporting: () => [session],
    sessions: () => [{ session, cwd: `/w/${name}` }],
    end: async (id, why, remove) => void asked.push(`${name} end ${id} ${why} ${remove}`),
    look: async () => void asked.push(`${name} look`),
    rehook: (id) => void asked.push(`${name} rehook ${id}`),
    stop: async () => void asked.push(`${name} stop`),
  });
  const both = joinReporting(part("claude", "s1"), part("codex", "t1"), (id) => id.startsWith("t"));
  expect(both.reporting()).toEqual(["s1", "t1"]);
  expect(both.sessions()).toEqual([{ session: "s1", cwd: "/w/claude" }, { session: "t1", cwd: "/w/codex" }]);
  expect([both.heldOff("s1"), both.heldOff("t1")]).toEqual([true, false]);
  await both.end("t1", "closed", true);
  both.rehook("s1");
  await both.look();
  await both.stop();
  expect(asked).toEqual(["claude heldOff s1", "codex heldOff t1", "codex end t1 closed true", "claude rehook s1", "claude look", "codex look", "claude stop", "codex stop"]);
});
