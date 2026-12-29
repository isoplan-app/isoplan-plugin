import { expect, test } from "vitest";
import type { Project } from "@isoplan/protocol";
import type { SessionGate } from "./approved.js";
import type { Link } from "./link.js";
import { createSourceSessionGate } from "./source-session-gate.js";

const APP: Project = { id: "github.com/team/app", name: "app" } as Project;

function gated() {
  const state = { takesRepo: true, takes: null as boolean | null, isAway: false, connected: false, pairAgain: null as "pairing" | "office-away" | null, opened: 0, link: null as Link | null };
  const inner: SessionGate = {
    home: async () => (state.takesRepo ? { home: APP, dormancy: null } : { home: null, dormancy: "not-approved" }),
    link: () => (state.link ??= (state.opened++, {} as Link)),
    current: () => state.link,
    drop: () => void (state.link = null),
    notWanted: () => {},
    mayConnect: async () => state.takesRepo,
  };
  return { state, gate: createSourceSessionGate(inner, { takes: () => state.takes, isAway: () => state.isAway, connected: () => state.connected, pairAgain: async () => state.pairAgain }) };
}

test("no link opens until the office has said yes, and what it says is asked again before each connect", async () => {
  const { state, gate } = gated();
  expect(await gate.home([APP])).toEqual({ home: null, dormancy: "source-not-said" });
  expect([gate.link(), await gate.mayConnect()]).toEqual([null, false]);
  state.isAway = true;
  expect(await gate.home([APP])).toEqual({ home: null, dormancy: "office-away" });
  expect([gate.link(), await gate.mayConnect()]).toEqual([null, false]);
  state.takes = false;
  expect(await gate.home([APP])).toEqual({ home: null, dormancy: "source-not-taken" });
  expect([gate.link(), await gate.mayConnect()]).toEqual([null, false]);
  state.takes = true;
  expect((await gate.home([APP])).home).toBe(APP);
  expect([gate.link() !== null, await gate.mayConnect()]).toEqual([true, true]);
  state.takesRepo = false;
  expect(await gate.mayConnect()).toBe(false);
});

test("an office that doesn't take the repo is never one to update", async () => {
  const { state, gate } = gated();
  state.takesRepo = false;
  state.takes = false;
  expect(await gate.home([APP])).toEqual({ home: null, dormancy: "not-approved" });
});

test("a link that is connected stays while the runner's own link is away; one that isn't is dropped, to open afresh", async () => {
  const { state, gate } = gated();
  state.takes = true;
  await gate.home([APP]);
  gate.link();
  state.takes = null;
  state.connected = true;
  expect((await gate.home([APP])).home).toBe(APP);
  expect(gate.current()).not.toBe(null);
  state.connected = false;
  await gate.home([APP]);
  expect([gate.current(), gate.link()]).toEqual([null, null]);
});

test("an office that ended this computer's pairing says so at once, whatever its link still looks like, but not of a repo it doesn't take", async () => {
  const { state, gate } = gated();
  state.takes = true;
  await gate.home([APP]);
  gate.link();
  state.takes = null;
  state.connected = true;
  state.pairAgain = "pairing";
  expect(await gate.home([APP])).toEqual({ home: null, dormancy: "pairing" });
  expect([gate.current(), gate.link(), await gate.mayConnect()]).toEqual([null, null, false]);
  state.pairAgain = "office-away";
  expect((await gate.home([APP])).dormancy).toBe("office-away");
  state.takesRepo = false;
  expect((await gate.home([APP])).dormancy).toBe("not-approved");
  state.pairAgain = "pairing";
  expect((await gate.home([APP])).dormancy).toBe("not-approved");
});
