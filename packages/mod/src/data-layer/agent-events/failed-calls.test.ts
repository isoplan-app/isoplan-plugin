// A model call that fails for good ends its turn, and no hook says so: Codex tells only that the call
// failed, as it does before it tries again.

import { expect, test } from "vitest";
import { by, madeUpRepo, storeIn, takeAll, type Store } from "./sessions-fixture.js";

const REPO = "C:/work/shop";
const FAILED = { status: "failed", token_usage: null, response_id: null, error: "refused" } as const;

const statuses = async (store: Store, now: number) => {
  const { agents, waits } = (await store.facts("s1", now))!;
  return [...agents.map((a) => a.status), waits.length];
};

async function working() {
  const store = await storeIn(madeUpRepo(REPO));
  const s = by("s1", REPO);
  await takeAll(store, [s.start(), s.prompt("go"), s.patch("a.ts")]);
  const failed = () => s.model({ input: 0, output: 0 }, FAILED);
  /** What the agent's footer shows: whether it takes a prompt now. */
  const footer = (ready: boolean) => store.sessions.footer("s1", { name: null, contextWindow: 1, used: true, ready, at: s.now() });
  return { store, s, failed, footer };
}

test("the lead is idle once nothing has followed a failed call for longer than Codex waits before it tries again", async () => {
  const { store, s, failed } = await working();
  await takeAll(store, [failed()]);
  const at = s.now();
  expect(await statuses(store, at + 40_000)).toEqual(["working", 0]);
  expect(await statuses(store, at + 50_000)).toEqual(["idle", 0]);
  expect((await store.facts("s1", at + 50_000))!.agents[0]!.statusSince).toBe(new Date(at).toISOString());
  expect((await store.sessions.lead("s1"))!.working).toBe(false);
});

test("a call tried again goes on with the turn, however late", async () => {
  const { store, s, failed } = await working();
  await takeAll(store, [failed()]);
  s.wait(90_000);
  await takeAll(store, [failed()]);
  expect(await statuses(store, s.now() + 1000)).toEqual(["working", 0]);
  s.wait(90_000);
  await takeAll(store, [s.model({ input: 10, output: 1 })]);
  expect(await statuses(store, s.now() + 100_000)).toEqual(["working", 0]);
  await takeAll(store, [s.stop()]);
  expect(await statuses(store, s.now() + 1000)).toEqual(["idle", 0]);
});

test("a tool call that was still running as the call failed says nothing of the turn", async () => {
  const { store, s, failed } = await working();
  await takeAll(store, [failed(), s.done("apply_patch")]);
  expect(await statuses(store, s.now() + 50_000)).toEqual(["idle", 0]);
});

test("a footer read since then says at once that the lead takes a prompt, or that it is still at it", async () => {
  const { store, s, failed, footer } = await working();
  await footer(true);
  await takeAll(store, [failed()]);
  // That one was read before.
  expect(await statuses(store, s.now() + 1000)).toEqual(["working", 0]);
  s.wait(1000);
  await footer(false);
  s.wait(60_000);
  await footer(false);
  expect(await statuses(store, s.now() + 1000)).toEqual(["working", 0]);
  s.wait(1000);
  await footer(true);
  expect(await statuses(store, s.now())).toEqual(["idle", 0]);
  // It shows nothing of a turn that goes on.
  await takeAll(store, [s.prompt("again"), s.patch("a.ts")]);
  expect(await statuses(store, s.now() + 100_000)).toEqual(["working", 0]);
});

test("a subagent whose call failed has failed, and its lead goes on without waiting for it", async () => {
  const { store, s } = await working();
  const kid = by("s1", REPO, { thread: "kid", start: s.now() });
  await takeAll(store, [kid.event("SubagentStart", { agent_id: "kid", agent_type: "default" }), kid.patch("b.ts")]);
  expect(await statuses(store, kid.now())).toEqual(["working", "working", 1]);
  await takeAll(store, [kid.model({ input: 0, output: 0 }, FAILED)]);
  for (let i = 0; i < 5; i++) {
    s.wait(4 * 60_000);
    await takeAll(store, [s.patch("a.ts")]);
    expect(await statuses(store, s.now())).toEqual(["working", "failed", 0]);
  }
  // Given more to do, it is at work again.
  kid.wait(20 * 60_000);
  await takeAll(store, [kid.model({ input: 10, output: 1 }, { turn_id: "kid-turn-2" })]);
  expect(await statuses(store, kid.now())).toEqual(["working", "working", 1]);
});
