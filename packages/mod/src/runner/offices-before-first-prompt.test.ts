// Before its first prompt a session is told what each office will be to it, and no office is told of it.

import { expect, test } from "vitest";
import { defaults } from "../data-layer/fixture.js";
import { computerWithRepo } from "../data-layer/hook-fed-fixture.js";
import { machineHomeIo } from "../data-layer/home.js";
import { officesBeforeFirstPrompt } from "./offices-before-first-prompt.js";

const config = {
  ...defaults,
  servers: ["takes", "says-nothing-yet", "older", "other-repos", "no-list"].map((label) => ({ label, server: `wss://${label}.example/data-layer` })),
};
const LISTS: Record<string, string[] | null> = { "other-repos": ["github.com/team/site"], "no-list": null };
const TAKES: Record<string, boolean | null> = { takes: true, "says-nothing-yet": null, older: false };

test("each office is ready, needs updating, or doesn't take the repo; one whose list isn't known is left out", async () => {
  const { repo } = computerWithRepo("wss://takes.example/data-layer");
  const lines = await officesBeforeFirstPrompt({
    source: "codex",
    cwd: repo,
    config,
    approved: ({ label }) => {
      const repos = label in LISTS ? LISTS[label]! : ["github.com/team/app"];
      return { refresh: async () => {}, repos: () => repos && new Set(repos) };
    },
    takes: (server) => TAKES[new URL(server).host.replace(".example", "")] ?? null,
    io: machineHomeIo(defaults.workspaceRepos),
  });
  expect(lines.map(({ label, state }) => [label, state])).toEqual([
    ["takes", "waiting"],
    ["says-nothing-yet", "waiting"],
    ["older", "source-not-taken"],
    ["other-repos", "not-approved"],
  ]);
});
