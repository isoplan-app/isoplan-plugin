// Before its first prompt a session is told what each office will be to it, and no office is told of it.

import { expect, test } from "vitest";
import { defaults } from "../data-layer/fixture.js";
import { computerWithRepo } from "../data-layer/hook-fed-fixture.js";
import { machineHomeIo } from "../data-layer/home.js";
import { officesBeforeFirstPrompt } from "./offices-before-first-prompt.js";

const config = {
  ...defaults,
  servers: ["takes", "says-nothing-yet", "cannot-be-reached", "older", "other-repos", "no-list", "not-paired"].map((label) => ({ label, server: `wss://${label}.example/data-layer` })),
};
const LISTS: Record<string, string[] | null> = { "other-repos": ["github.com/team/site"], "no-list": null, "not-paired": null };
const TAKES: Record<string, boolean | null> = { takes: true, "says-nothing-yet": null, older: false };

test("each office is ready, can't be reached, needs updating, doesn't take the repo or waits for this computer to be paired; one whose list can't be had is left out", async () => {
  const { repo } = computerWithRepo("wss://takes.example/data-layer");
  const { lines, isAll } = await officesBeforeFirstPrompt({
    source: "codex",
    cwd: repo,
    config,
    approved: ({ label }) => {
      const repos = label in LISTS ? LISTS[label]! : ["github.com/team/app"];
      return { refresh: async () => {}, repos: () => repos && new Set(repos), problem: () => (label === "not-paired" ? "pairing" : repos ? null : "unreachable") };
    },
    takes: (server) => TAKES[new URL(server).host.replace(".example", "")] ?? null,
    isAway: (server) => server.includes("cannot-be-reached"),
    io: machineHomeIo(defaults.workspaceRepos),
  });
  expect(lines.map(({ label, state }) => [label, state])).toEqual([
    ["takes", "waiting"],
    ["says-nothing-yet", "waiting"],
    ["cannot-be-reached", "disconnected"],
    ["older", "source-not-taken"],
    ["other-repos", "not-approved"],
    ["not-paired", "pairing"],
  ]);
  expect(isAll).toBe(false);
});
