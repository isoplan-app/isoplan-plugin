import { expect, test } from "vitest";
import { by, madeUpRepo, storeIn, takeAll } from "./sessions-fixture.js";
import { threadOfTranscript } from "./subagents.js";

const REPO = "/w/shop";
const KID = "01a2a9bc-bf25-73c1-953e-786a35d98ac5";

test("subagents started at once are told apart by order, one that was refused left out, and by id where the answer gives it", async () => {
  const store = await storeIn(madeUpRepo(REPO));
  const s = by("s1", REPO);
  const spawn = (task: string, id: string) => s.event("PreToolUse", { tool_name: "collaborationspawn_agent", tool_input: { task_name: task, message: "do it" }, tool_use_id: id });
  const answered = (id: string, response: unknown) => s.event("PostToolUse", { tool_name: "collaborationspawn_agent", tool_input: {}, tool_use_id: id, tool_response: response });
  const first = (thread: string) => ({ ...s.event("SubagentStart", { agent_id: thread, agent_type: "reviewer" }), thread });
  await takeAll(store, [s.start(), s.prompt("go"), spawn("refused", "c0"), spawn("tests", "c1"), spawn("docs", "c2"), spawn("lint", "c3")]);
  await takeAll(store, [answered("c1", '{"task_name":"/root/tests"}'), answered("c2", '{"task_name":"/root/docs"}'), answered("c3", { agent_id: "k-lint" })]);
  await takeAll(store, [first("k-tests"), first("k-lint"), first("k-docs")]);
  const facts = (await store.facts("s1"))!;
  expect(facts.agents.slice(1).map((a) => [a.id, a.task, a.agentType])).toEqual([
    ["codex:k-tests", "tests", "reviewer"],
    ["codex:k-lint", "lint", "reviewer"],
    ["codex:k-docs", "docs", "reviewer"],
  ]);
});

test("one that goes quiet with whoever started it has stalled, and says where", async () => {
  const store = await storeIn(madeUpRepo(REPO));
  const s = by("s1", REPO);
  await takeAll(store, [s.start(), s.prompt("go"), s.tool("spawn_agent", { message: "secret plan" })]);
  const kid = by("s1", REPO, { thread: KID, start: s.now() });
  await takeAll(store, [kid.patch("a.ts")]);
  const agent = async (minutes: number) => (await store.facts("s1", kid.now() + minutes * 60000))!.agents.find((a) => a.id === `codex:${KID}`);
  expect(await agent(4)).toMatchObject({ status: "working", doing: { kind: "write", file: "a.ts" }, task: null });
  expect(await agent(6)).toMatchObject({ status: "stalled", doing: { kind: "write", file: "a.ts" } });
  // Past the window its edits count in, it is out of view while the session goes on.
  s.wait(31 * 60000);
  await takeAll(store, [s.model({ input: 10, output: 1 })]);
  expect((await store.facts("s1"))!.agents).toHaveLength(1);
});

test("an agent stops the subagent it names, by its name, its path or its id, and the older tool those under it too", async () => {
  const store = await storeIn(madeUpRepo(REPO));
  const s = by("s1", REPO);
  const start = async (starter: ReturnType<typeof by>, task: string, thread: string, more: object = {}) => {
    await takeAll(store, [starter.tool("collaborationspawn_agent", { task_name: task, message: "do it" }), starter.done("collaborationspawn_agent", { task_name: `/root/${task}`, ...more })]);
    const kid = by("s1", REPO, { thread, start: starter.now() });
    await takeAll(store, [kid.event("SubagentStart", { agent_id: thread, agent_type: "default" }), kid.patch(`${thread}.ts`)]);
    s.wait(3000);
    return kid;
  };
  const stopped = async (starter: ReturnType<typeof by>, tool: string, target: unknown, answer: unknown = '{"previous_status":"running"}') => {
    await takeAll(store, [starter.tool(tool, { target }), starter.done(tool, answer, undefined, { target })]);
    return (await store.facts("s1"))!.agents.slice(1).flatMap((a) => (a.status === "working" ? [a.id.slice(6)] : []));
  };
  await takeAll(store, [s.start(), s.prompt("go")]);
  const kid = await start(s, "tests", "k1");
  await start(kid, "tests", "k1-under");
  await start(s, "docs", "k2");
  const lint = await start(s, "lint", "k3", { agent_id: "k3" });
  await start(lint, "deep", "k3-under");
  const all = ["k1", "k1-under", "k2", "k3", "k3-under"];

  // One that names nobody, or whoever calls, stops nobody.
  for (const target of ["nobody", "/root", "/root/docs/tests", "s1", "", 3, undefined]) expect([target, await stopped(s, "collaborationinterrupt_agent", target)]).toEqual([target, all]);
  // Not the one of the same name under it, which the other call names from where it is.
  kid.wait(60000);
  const again = s.done("collaborationinterrupt_agent", '{"previous_status":"running"}', "s1-again", { target: "tests" });
  expect(await stopped(s, "collaborationinterrupt_agent", "tests")).toEqual(["k1-under", "k2", "k3", "k3-under"]);
  expect(await stopped(kid, "interrupt_agent", "tests")).toEqual(["k2", "k3", "k3-under"]);
  expect(await stopped(kid, "stop_agent", "/root/docs", "")).toEqual(["k3", "k3-under"]);
  expect(await stopped(s, "multi_agent_v1close_agent", "k3")).toEqual([]);
  // Given more to do, it has a turn of its own again.
  kid.wait(60000);
  await takeAll(store, [kid.model({ input: 10, output: 1 }, { turn_id: "k1-turn-2" })]);
  const k1 = async () => (await store.facts("s1"))!.agents.find((a) => a.id === "codex:k1")!.status;
  expect(await k1()).toBe("working");
  // The call that stopped it, told again late, isn't about that one.
  await takeAll(store, [again]);
  expect(await k1()).toBe("working");
});

test("a transcript's name says whose it is", () => {
  expect(threadOfTranscript(`C:\\Users\\sam\\.codex\\sessions\\2026\\12\\24\\rollout-2026-12-24T21-24-29-${KID}.jsonl`)).toBe(KID);
  expect(threadOfTranscript(`/Users/sam/.codex/sessions/2026/12/24/rollout-2026-12-24T21-24-29-${KID}.jsonl.zst`)).toBe(KID);
  expect(threadOfTranscript(null)).toBe(null);
  expect(threadOfTranscript("/tmp/other.jsonl")).toBe(null);
});
