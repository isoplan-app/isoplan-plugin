// Before its first prompt a session is told what each office will be to it, and no office is told of it.

import { expect, test } from "vitest";
import type { Asked, ListProblem } from "../data-layer/approved.js";
import type { Config, Office } from "../data-layer/config.js";
import { defaults } from "../data-layer/fixture.js";
import { computerWithRepo } from "../data-layer/hook-fed-fixture.js";
import { machineHomeIo } from "../data-layer/home.js";
import { createOfficesBeforeFirstPrompt } from "./offices-before-first-prompt.js";

const APP = "github.com/team/app";
const serverOf = (label: string) => `wss://${label}.example/data-layer`;
const labelOf = (server: string) => new URL(server).host.replace(".example", "");

/** What the runner knows of one office; `list` is its repos, or null while this computer can't read it. */
interface Known {
  list?: string[] | null;
  version?: string | null;
  problem?: ListProblem;
  takes?: boolean | null;
  isAway?: boolean;
  isUnpaired?: boolean;
  asked?: Asked;
}

function session(offices: Record<string, Known>) {
  const { repo } = computerWithRepo(serverOf("takes"));
  const config: Config = { ...defaults, servers: Object.keys(offices).map((label) => ({ label, server: serverOf(label) })) };
  const paired: string[] = [];
  const look = createOfficesBeforeFirstPrompt({
    source: "codex",
    cwd: repo,
    approved: ({ server }: Office) => {
      const of = () => offices[labelOf(server)]!;
      return {
        refresh: async () => {},
        repos: () => (of().list === null ? null : new Set(of().list ?? [APP])),
        version: () => (of().version === undefined ? (of().list === null ? null : JSON.stringify(of().list ?? [APP])) : of().version!),
        problem: () => of().problem ?? null,
        ask: async () => of().asked ?? "listed",
      };
    },
    takes: (server) => offices[labelOf(server)]!.takes ?? null,
    isAway: (server) => !!offices[labelOf(server)]!.isAway,
    isUnpaired: (server) => !!offices[labelOf(server)]!.isUnpaired,
    onPaired: (server) => void paired.push(labelOf(server)),
    io: ({ workspaceRepos }) => machineHomeIo(workspaceRepos),
  });
  return { paired, look: async () => (await look(config)).map(({ label, state, ended }) => [label, state, ...(ended ? ["ended"] : [])]) };
}

test("each office is ready, can't be reached, needs updating, doesn't take the repo or waits for this computer to be paired; one whose list can't be had is left out", async () => {
  const { look } = session({
    takes: { takes: true },
    "says-nothing-yet": {},
    "cannot-be-reached": { isAway: true },
    older: { takes: false },
    "other-repos": { list: ["github.com/team/site"] },
    "no-list": { list: null, problem: "unreachable" },
    "not-paired": { list: null, problem: "pairing" },
  });
  expect(await look()).toEqual([
    ["takes", "waiting"],
    ["says-nothing-yet", "waiting"],
    ["cannot-be-reached", "disconnected"],
    ["older", "source-not-taken"],
    ["other-repos", "not-approved"],
    ["not-paired", "pairing"],
  ]);
});

test("an office that ends this computer's pairing while the session waits says so, also once its list is too old to go by, and is ready again once it is paired", async () => {
  const offices: Record<string, Known> = { acme: { takes: true }, "other-repos": { list: ["github.com/team/site"], takes: true } };
  const { look, paired } = session(offices);
  expect(await look()).toEqual([["acme", "waiting"], ["other-repos", "not-approved"]]);
  for (const office of Object.values(offices)) Object.assign(office, { takes: null, isUnpaired: true, asked: "pairing" });
  expect(await look()).toEqual([["acme", "pairing", "ended"], ["other-repos", "not-approved"]]);
  Object.assign(offices.acme!, { list: null, version: "v1", problem: "unreachable" });
  expect((await look())[0]).toEqual(["acme", "pairing", "ended"]);
  offices.acme = { takes: true };
  expect((await look())[0]).toEqual(["acme", "waiting"]);
  expect(paired).toEqual([]);
});

test("a repo that an admin adds or takes out while the session waits is seen", async () => {
  const offices: Record<string, Known> = { acme: { takes: true, list: [] } };
  const { look } = session(offices);
  expect(await look()).toEqual([["acme", "not-approved"]]);
  offices.acme!.list = [APP];
  expect(await look()).toEqual([["acme", "waiting"]]);
  offices.acme!.list = [];
  expect(await look()).toEqual([["acme", "not-approved"]]);
});
