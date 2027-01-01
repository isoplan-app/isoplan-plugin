// The facts of real Codex sessions, folded from the hook payloads they sent (recorded.ts).

import fs from "node:fs";
import { FactsSchema } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { recorded, type Recording } from "./recorded.js";
import { by, madeUpRepo, savedFile, storeIn, takeAll } from "./sessions-fixture.js";

const REPOS = { Windows: "C:/work/shop", macOS: "/Users/sam/work/shop" };
const RECORDINGS: Recording[] = ["one-subagent", "nested-subagents", "older-subagent-tool", "stopped-by-the-person", "compacted-then-cleared", "patch-typed-in-the-shell", "interrupted-subagent", "resumed-and-forked"];
const inShop = (branch: string | null = "main") => madeUpRepo(REPOS.Windows, branch);

test.each(Object.entries(REPOS))("a session on %s: its lead, its subagent, whose edits are whose, and what each said", async (_, root) => {
  const store = await storeIn(madeUpRepo(root));
  const events = recorded("one-subagent", root);
  await takeAll(store, events);
  const session = events[0]!.session;
  const helper = events.find((e) => e.event === "SubagentStart")!.thread;
  const facts = (await store.facts(session))!;

  expect(FactsSchema.safeParse(facts).error).toBe(undefined);
  expect(facts.session).toMatchObject({ id: `codex:${session}`, source: "codex", lead: `codex:${session}:lead`, title: "main", titleFrom: "branch", branch: "main", checkout: root, status: "active", lights: "on" });
  expect(facts.agents.map((a) => [a.id, a.startedBy, a.task, a.agentType, a.status])).toEqual([
    [`codex:${session}:lead`, null, null, null, "idle"],
    [`codex:${helper}`, `codex:${session}:lead`, "helper", null, "done"],
  ]);
  expect(facts.edits.map((e) => [e.agent, e.file, e.branch])).toEqual([
    [`codex:${session}:lead`, "lead.txt", "main"],
    [`codex:${helper}`, "sub.txt", "main"],
  ]);
  expect(facts.edits.every((e) => /^[0-9a-f]{32}$/.test(e.key!))).toBe(true);
  expect(facts.reports.map((r) => r.agent)).toEqual([`codex:${session}:lead`, `codex:${helper}`]);
  // What only Claude Code has isn't claimed.
  expect(Object.keys(facts).sort()).toEqual(["agents", "edits", "reads", "reports", "session", "waits"]);
});

test("a subagent's subagent is its own, and one given more work is at work again, then done", async () => {
  const store = await storeIn(inShop());
  const events = recorded("nested-subagents", REPOS.Windows);
  const [kid, grandkid] = [...new Set(events.filter((e) => e.event === "SubagentStart").map((e) => e.thread))];
  const session = events[0]!.session;
  const lead = `codex:${session}:lead`;
  const statusOf = async (id: string) => (await store.facts(session))?.agents.find((a) => a.id === `codex:${id}`)?.status;

  const seen: unknown[] = [];
  for (const event of events) {
    await store.sessions.take(event);
    const now = await statusOf(kid!);
    if (now !== seen.at(-1)) seen.push(now);
  }
  expect(seen).toEqual(["working", "done", "working", "done"]);
  const facts = (await store.facts(session))!;
  expect(facts.agents.slice(1).map((a) => [a.id, a.startedBy, a.task])).toEqual([
    [`codex:${kid}`, lead, "kid"],
    [`codex:${grandkid}`, `codex:${kid}`, "grandkid"],
  ]);
  // Never what it was told to do.
  expect(JSON.stringify(facts)).not.toContain("PLAN:");
});

test("the lead waits on a subagent at work", async () => {
  const store = await storeIn(inShop());
  const events = recorded("older-subagent-tool", REPOS.Windows);
  const kid = events.find((e) => e.event === "SubagentStart")!.thread;
  await takeAll(store, events.slice(0, events.findIndex((e) => e.event === "SubagentStop")));
  const facts = (await store.facts(events[0]!.session))!;
  expect(facts.waits).toMatchObject([{ waiter: facts.session.lead, on: `codex:${kid}` }]);
  expect(facts.agents.map((a) => a.status)).toEqual(["working", "working"]);
  expect(facts.agents[0]!.doing?.kind).toBe("talk");
});

test("a subagent its lead stops is stopped, for as long as the lead goes on without it", async () => {
  const store = await storeIn(inShop());
  const events = recorded("interrupted-subagent", REPOS.Windows);
  const session = events[0]!.session;
  const seen: string[] = [];
  for (const event of events) {
    await store.sessions.take(event);
    const [, kid] = (await store.facts(session))?.agents ?? [];
    if (kid && kid.status !== seen.at(-1)) seen.push(kid.status);
  }
  expect(seen).toEqual(["working", "stopped"]);
  const lead = by(session, REPOS.Windows, { start: events.at(-1)!.at });
  lead.wait(20 * 60000);
  await takeAll(store, [lead.prompt("go on"), lead.patch("a.txt")]);
  const facts = (await store.facts(session))!;
  expect([facts.agents.map((a) => a.status), facts.waits]).toEqual([["working", "stopped"], []]);
});

test("a turn the person stops is over, and the next one is a turn of its own", async () => {
  const store = await storeIn(inShop());
  const events = recorded("stopped-by-the-person", REPOS.Windows);
  const seen: string[] = [];
  for (const event of events) {
    await store.sessions.take(event);
    const lead = (await store.facts(event.session))?.agents[0];
    if (lead) seen.push(`${event.event} ${lead.status}`);
  }
  expect(seen.filter((s) => /^(UserPromptSubmit|Interrupt|Stop)/.test(s))).toEqual(["UserPromptSubmit working", "Interrupt idle", "UserPromptSubmit working", "Interrupt idle", "UserPromptSubmit working", "Stop idle"]);
});

test("a compaction isn't a turn, and /clear starts another session", async () => {
  const store = await storeIn(inShop());
  const events = recorded("compacted-then-cleared", REPOS.Windows);
  const [first, cleared] = [...new Set(events.map((e) => e.session))];
  const upTo = events.findIndex((e) => e.event === "PostCompact") + 2;
  await takeAll(store, events.slice(0, upTo));
  expect((await store.facts(first!))!.agents[0]!.status).toBe("idle");
  expect(await store.sessions.lead(first!)).toMatchObject({ compacted: true });
  await takeAll(store, events.slice(upTo));
  expect(await store.sessions.lead(cleared!)).toMatchObject({ compacted: false });
  expect((await store.facts(cleared!))!.agents).toHaveLength(1);
});

test("a patch typed in the shell is the edit it made, once, and a command's file is in the folder it ran in", async () => {
  const store = await storeIn(madeUpRepo(REPOS.Windows, "main", ["inner"]));
  const events = recorded("patch-typed-in-the-shell", REPOS.Windows);
  await takeAll(store, events);
  expect((await store.facts(events[0]!.session))!.edits.map((e) => e.file)).toEqual(["viashell.txt", "inner/rel.txt"]);
  // The second session's only model call failed, with no Stop after it: it stays at work until it has been quiet for long.
  const failed = events.at(-1)!;
  expect((await store.facts(failed.session))!.agents[0]).toMatchObject({ status: "working", usage: null });
  expect((await store.facts(failed.session, failed.at + 6 * 60000))!.agents[0]!.status).toBe("idle");
});

test.each(RECORDINGS)("every event of %s told twice, and once more at the end, changes nothing", async (name) => {
  const once = await storeIn(inShop());
  const again = await storeIn(inShop());
  const events = recorded(name, REPOS.Windows);
  await takeAll(once, events);
  for (const event of events) await takeAll(again, [event, event]);
  await takeAll(again, events);
  for (const session of new Set(events.map((e) => e.session))) expect(await again.facts(session)).toEqual(await once.facts(session));
});

test.each(RECORDINGS)("Isoplan's app started again after each event of %s loses nothing", async (name) => {
  const events = recorded(name, REPOS.Windows);
  const kept = await storeIn(inShop());
  let store = await storeIn(inShop());
  const used = new Map<string, number>();
  for (const event of events) {
    await kept.sessions.take(event);
    await store.sessions.take(event);
    store = await storeIn(inShop(), { claudeDir: store.claudeDir });
    const facts = await store.facts(event.session);
    expect(facts).toEqual(await kept.facts(event.session));
    // The office never takes a lower total than it has.
    for (const { id, usage } of facts?.agents ?? []) {
      const total = usage ? usage.input + usage.cacheRead + usage.cacheWrite + usage.output : 0;
      expect(total).toBeGreaterThanOrEqual(used.get(id) ?? 0);
      used.set(id, total);
    }
  }
});

test("nothing is reported before the session's first prompt, whatever its footer shows", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  await store.sessions.footer("s1", { name: null, contextWindow: 258400, used: false, at: s.now() });
  await store.sessions.take(s.start());
  expect(await store.facts("s1")).toBe(null);
  expect([store.sessions.hasTurns("s1"), store.sessions.isNew("s1")]).toEqual([false, true]);
  await store.sessions.take(s.prompt("fix the cart"));
  expect((await store.facts("s1"))!.agents[0]!.status).toBe("working");
  expect(store.sessions.hasTurns("s1")).toBe(true);
});

test("a session nothing is known of, or resumed with answers in it, counts as one with turns", async () => {
  const store = await storeIn(inShop());
  expect(store.sessions.hasTurns("never-heard-of")).toBe(true);
  await store.sessions.footer("resumed", { name: "Cart fixes", contextWindow: 258400, used: true, at: 1 });
  expect(store.sessions.hasTurns("resumed")).toBe(true);
  expect([store.sessions.isNew("never-heard-of"), store.sessions.isNew("resumed")]).toEqual([false, false]);
});

test("where nobody sees what its agent shows, a session is new by how it began: never one resumed or forked", async () => {
  const store = await storeIn(inShop());
  const isNew = async (id: string, source: string) => {
    await store.sessions.take(by(id, REPOS.Windows).start(source));
    return store.sessions.isNew(id);
  };
  expect([await isNew("a", "startup"), await isNew("b", "clear"), await isNew("c", "resume"), await isNew("d", "fork")]).toEqual([true, true, false, false]);
  await store.sessions.take(by("a", REPOS.Windows).prompt("fix the cart"));
  expect(store.sessions.isNew("a")).toBe(false);
});

test("the session's folder is where it was prompted, never where a command ran", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  await takeAll(store, [s.start(), s.prompt("go"), s.tool("Bash", { command: "ls" }, { cwd: "D:\\elsewhere" })]);
  expect(store.sessions.folders()).toMatchObject([{ session: "s1", cwd: REPOS.Windows }]);
});

test("a turn held at its end goes on, and ends at its next end", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  const status = async () => (await store.facts("s1"))!.agents[0]!.status;
  await takeAll(store, [s.start(), s.prompt("go"), s.model({ input: 10, output: 1 })]);
  // Held by Isoplan, which knows.
  await store.sessions.take(s.stop("Done?"), { goesOn: true });
  expect(await status()).toBe("working");
  await store.sessions.take(s.stop("Done.", true));
  expect(await status()).toBe("idle");
  // Held by another tool's hook: the next model call of the same turn says so.
  await store.sessions.take(s.model({ input: 20, output: 1 }));
  expect(await status()).toBe("working");
  await store.sessions.take(s.stop("Really done.", true));
  expect(await status()).toBe("idle");
});

test("a late event of a turn that has ended doesn't open it", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  const [start, prompt, late, stop] = [s.start(), s.prompt("go"), s.model({ input: 10, output: 1 }), s.stop()];
  await takeAll(store, [start, prompt, stop, late]);
  const lead = (await store.facts("s1"))!.agents[0]!;
  expect(lead.status).toBe("idle");
  expect(lead.usage).toMatchObject({ input: 10, output: 1 });
  // Nor does anything of one the person stopped.
  await takeAll(store, [s.prompt("more"), s.interrupt(), s.model({ input: 10, output: 1 })]);
  expect((await store.facts("s1"))!.agents[0]!.status).toBe("idle");
});

test("the handover's files are the lead's own patches, newest first, a subagent's not among them", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  const sub = by("s1", REPOS.Windows, { thread: "kid" });
  await takeAll(store, [s.start(), s.prompt("go"), s.patch("a.ts", "..\\shop-fix\\b.ts"), sub.patch("c.ts"), s.patch("a.ts")]);
  expect(store.sessions.editedFiles("s1")).toEqual(["C:/work/shop/a.ts", "C:/work/shop-fix/b.ts"]);
});

test("a state that can't be read is left alone and said, and the session starts again from its next event", async () => {
  const store = await storeIn(inShop());
  const s = by("s1", REPOS.Windows);
  await takeAll(store, [s.start(), s.prompt("go")]);
  const file = savedFile(store.claudeDir, "s1");
  fs.writeFileSync(file, "{ half a fi");
  const again = await storeIn(inShop(), { claudeDir: store.claudeDir });
  expect(again.logged.join("\n")).toContain("s1.json");
  expect(fs.readFileSync(file, "utf8")).toBe("{ half a fi");
  await again.sessions.take(s.model({ input: 10, output: 1 }));
  expect(again.sessions.state("s1")?.prompted).toBe(true);
});

test("a session's id can't name a file elsewhere", async () => {
  const store = await storeIn(inShop());
  await expect(store.sessions.take({ ...by("s1", REPOS.Windows).prompt("go"), session: "../../pipe", thread: "../../pipe" })).rejects.toThrow("no codex session's id");
});
