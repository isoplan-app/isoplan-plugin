// A session resumed in another repo goes to that repo's office, and nothing it said before goes with it.

import { expect, test } from "vitest";
import type { Where } from "../git.js";
import { by, madeUpRepo, storeIn, takeAll } from "./sessions-fixture.js";

const SHOP = "C:/work/shop";
const DIARY = "C:/private/diary";

/** Two repos and another checkout of the first. */
function repos() {
  const shop = madeUpRepo(SHOP);
  const diary = madeUpRepo(DIARY, "private");
  const beside: Where = { toplevel: "C:/work/shop-fix", commonDir: `${SHOP}/.git`, branch: "fix" };
  return { ...shop, resolve: async (dir: string) => (await shop.resolve(dir)) ?? (await diary.resolve(dir)) ?? (dir.replaceAll("\\", "/") === beside.toplevel ? beside : null) };
}

/** A session that worked in `folder` with a subagent, and was named there. */
async function workedIn(folder: string) {
  const store = await storeIn(repos());
  const s = by("s1", folder);
  await takeAll(store, [s.start(), s.prompt("go"), s.tool("collaborationspawn_agent", { task_name: "PRIVATE_task" }), s.done("collaborationspawn_agent", '{"task_name":"/root/PRIVATE_task"}')]);
  const kid = by("s1", folder, { thread: "kid", start: s.now() });
  await takeAll(store, [kid.event("SubagentStart", { agent_id: "kid", agent_type: "default" }), kid.event("SubagentStop", { agent_id: "kid", agent_type: "default", agent_transcript_path: null, stop_hook_active: false, last_assistant_message: "PRIVATE words of a subagent" })]);
  s.wait(5000);
  await takeAll(store, [s.model({ input: 1000, output: 10 }), s.stop("PRIVATE words")]);
  const named = (name: string, at: number) => store.sessions.footer("s1", { name, contextWindow: 258400, used: true, at });
  await named("PRIVATE title", s.now());
  /** The session, resumed in `there` a minute later. */
  const resumed = (there: string) => by("s1", there, { start: s.now() + 60_000 });
  return { store, s, kid, named, resumed };
}

test("what a session said, was named and had subagents do in one repo isn't told in another it is resumed in", async () => {
  const { store, named, resumed } = await workedIn("C:\\private\\diary");
  const s = resumed("C:\\work\\shop");
  await takeAll(store, [s.start("resume"), s.prompt("now this")]);
  await named("PRIVATE title", s.now());
  const facts = (await store.facts("s1"))!;
  expect(JSON.stringify(facts)).not.toContain("PRIVATE");
  expect(facts.agents.map((a) => a.id)).toEqual(["codex:s1:lead"]);
  expect([facts.session.title, facts.session.titleFrom]).toEqual(["main", "branch"]);
  // What it says from here on is.
  await takeAll(store, [s.model({ input: 10, output: 1 }), s.stop("The cart is fixed")]);
  await named("Cart totals", s.now());
  const then = (await store.facts("s1"))!;
  expect([then.session.title, then.reports.map((r) => r.text)]).toEqual(["Cart totals", ["The cart is fixed"]]);
  // Its tokens count on, as the office never takes fewer than it has.
  expect(then.agents[0]!.usage).toMatchObject({ input: 1010, output: 11 });
});

test("a subagent of the other repo that is given more to do here shows, without the name of what it did there", async () => {
  const { store, resumed } = await workedIn("C:\\private\\diary");
  const s = resumed("C:\\work\\shop");
  await takeAll(store, [s.start("resume"), s.prompt("now this")]);
  const kid = by("s1", "C:\\work\\shop", { thread: "kid", start: s.now() });
  await takeAll(store, [kid.patch("a.ts")]);
  const facts = (await store.facts("s1"))!;
  expect(facts.agents.map((a) => [a.id, a.task, a.status])).toEqual([["codex:s1:lead", null, "working"], ["codex:kid", null, "working"]]);
  expect(JSON.stringify(facts)).not.toContain("PRIVATE");
});

test("resumed in another checkout of the same repo, or in a folder of it, it keeps it all", async () => {
  for (const there of ["C:\\work\\shop-fix", "C:\\work\\shop\\src"]) {
    const { store, resumed } = await workedIn("C:\\work\\shop");
    const s = resumed(there);
    await takeAll(store, [s.start("resume"), s.prompt("go on")]);
    const facts = (await store.facts("s1"))!;
    expect([facts.session.title, facts.agents.length, facts.reports.length]).toEqual(["PRIVATE title", 2, 2]);
  }
});

test("back in the first repo, it has what it said there, and not what it said meanwhile", async () => {
  const { store, resumed } = await workedIn("C:\\work\\shop");
  const away = resumed("C:\\private\\diary");
  await takeAll(store, [away.start("resume"), away.prompt("and this"), away.stop("SECRET words")]);
  // The office of the first isn't told either while the session is still reported from there.
  expect(JSON.stringify(await store.facts("s1"))).not.toContain("SECRET");
  away.wait(1000);
  const back = by("s1", "C:\\work\\shop", { start: away.now() });
  await takeAll(store, [back.start("resume"), back.prompt("now this")]);
  const facts = (await store.facts("s1"))!;
  expect(JSON.stringify(facts)).not.toContain("SECRET");
  expect([facts.session.title, facts.agents[1]!.task]).toEqual(["PRIVATE title", "PRIVATE_task"]);
});

test("a late start of the session, or one told again, doesn't put it back in the folder it left", async () => {
  const store = await storeIn(repos());
  const [before, now] = [by("s1", "C:\\private\\diary"), by("s1", "C:\\work\\shop", { start: Date.parse("2026-12-24T13:00:00Z") })];
  const start = before.start("resume");
  await takeAll(store, [start, now.prompt("go"), start]);
  expect(store.sessions.state("s1")!.folder).toBe(SHOP);
  const late = await storeIn(repos());
  await takeAll(late, [now.start("resume"), now.prompt("go"), start]);
  expect(late.sessions.state("s1")!.folder).toBe(SHOP);
});
