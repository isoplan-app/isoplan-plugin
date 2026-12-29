import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { agent, gitRepo, gitWorktree, line } from "../../data-layer/fixture.js";
import { recordDrivenSession } from "../../profile/driven-sessions.js";
import { profileDir } from "../../profile/folder.js";
import { at, counter, did, MODEL, reply, sum } from "./fixture.js";

beforeEach(() => void vi.stubEnv("TZ", "UTC"));
afterEach(() => void vi.unstubAllEnvs());

const NOW = "2026-12-20T12:00:00Z";
const edit = (file: string, id = "e1") => ({ id, name: "Edit", input: { file_path: file } });

test("a reply counts once however many lines it has, with what its last line says it wrote", async () => {
  const c = counter();
  const file = c.lead("s1", [reply("r1", "2026-12-19T10:00:00Z", { written: 5 }), reply("r1", "2026-12-19T10:00:01Z", { written: 8 })]);
  expect((await c.count(NOW)).days["2026-12-19"]).toMatchObject({ started: 1, active: 1, subagents: 0, tokens: { [MODEL]: { written: 8, newRead: 10, reRead: 100 } } });
  // The same reply's next line, after a count.
  c.append(file, reply("r1", "2026-12-19T10:00:02Z", { written: 9 }));
  expect(sum(await c.count(NOW))).toMatchObject({ started: 1, active: 1, written: 9, newRead: 10, reRead: 100 });
});

test("a day is the computer's own, a reply past midnight stays on the day it began, and a day counted keeps its date in another time zone", async () => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  const c = counter();
  const file = c.lead("s1", [reply("r1", "2026-12-18T14:59:59Z", { written: 1 }), reply("r1", "2026-12-18T15:00:01Z", { written: 4 }), reply("r2", "2026-12-18T15:00:02Z", { written: 2 })]);
  const first = await c.count(NOW);
  expect(first.days["2026-12-18"]!.tokens[MODEL]!.written).toBe(4);
  expect(first.days["2026-12-19"]).toMatchObject({ started: 0, active: 1, tokens: { [MODEL]: { written: 2 } } });

  vi.stubEnv("TZ", "America/New_York");
  c.append(file, reply("r3", "2026-12-19T15:00:00Z", { written: 1 }));
  const second = await c.count(NOW);
  expect(second.days["2026-12-18"]).toEqual(first.days["2026-12-18"]);
  expect(sum(second).written).toBe(7);
  // Written anew, the file still adds only what is newer.
  c.lead("s1", [reply("r1", "2026-12-18T14:59:59Z", { written: 1 }), reply("r2", "2026-12-18T15:00:02Z", { written: 2 }), reply("r3", "2026-12-19T15:00:00Z", { written: 1 }), reply("r4", "2026-12-19T16:00:00Z", { written: 1 })]);
  const third = await c.count(NOW);
  expect(third.days["2026-12-18"]).toEqual(first.days["2026-12-18"]);
  expect(sum(third)).toMatchObject({ written: 8, started: 1 });
});

test("a last line still being written is counted once it is whole, and a U+2028 in a message ends no line", async () => {
  const c = counter();
  const whole = JSON.stringify({ ...reply("r2", "2026-12-19T10:00:05Z", { written: 3 }), note: "a\u2028b" }) + "\n";
  const file = c.lead("s1", [reply("r1", "2026-12-19T10:00:00Z")]);
  fs.appendFileSync(file, whole.slice(0, 80));
  expect(sum(await c.count(NOW)).written).toBe(1);
  fs.appendFileSync(file, whole.slice(80));
  expect(sum(await c.count(NOW)).written).toBe(4);
});

test("counting again changes nothing, and gives what one count of the whole gives", async () => {
  const [often, once] = [counter(), counter()];
  const lines = Array.from({ length: 12 }, (_, i) => reply(`r${i >> 1}`, `2026-12-1${4 + (i >> 2)}T10:00:0${i % 4}Z`, { written: i + 1 }));
  const file = often.lead("s1", lines.slice(0, 1));
  for (const l of lines.slice(1)) {
    await often.count(NOW);
    often.append(file, l);
  }
  once.lead("s1", lines);
  const all = await once.count(NOW);
  expect((await often.count(NOW)).days).toEqual(all.days);
  expect((await often.count(NOW)).days).toEqual(all.days);
});

test.each([["the copy is read last", "a", "b"], ["the copy is read first", "b", "a"]])("a session continued in a new file is one session: %s", async (_, source, copy) => {
  const c = counter();
  const skill = { type: "user", uuid: "u1", timestamp: "2026-12-18T10:01:00Z", origin: { kind: "human" }, message: { content: "<command-message>x</command-message>\n<command-name>/x</command-name>" } };
  const kept = [reply("r2", "2026-12-18T10:00:00Z"), skill];
  // The copy of a reply may have its usage left out.
  const bare = reply("r3", "2026-12-18T10:02:00Z");
  Object.assign(bare.message.usage, { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  c.lead(source, [reply("r1", "2026-12-17T10:00:00Z"), ...kept, reply("r3", "2026-12-18T10:02:00Z"), at("2026-12-18T11:00:00Z", { type: "continued-in" })]);
  c.lead(copy, [...kept, bare, reply("r4", "2026-12-18T12:00:00Z"), reply("r5", "2026-12-19T10:00:00Z")]);
  const u = await c.count(NOW);
  expect(sum(u)).toMatchObject({ started: 1, active: 3, written: 5, skills: 1 });
  expect(u.days["2026-12-17"]!.started).toBe(1);
});

test("subagents and a workflow's agents count on the day they first replied, and its journal never", async () => {
  const c = counter();
  c.lead("s1", [reply("r1", "2026-12-18T10:00:00Z")]);
  agent(c.home, "s1", "a1", {}, [reply("r2", "2026-12-18T23:00:00Z"), reply("r3", "2026-12-19T01:00:00Z")]);
  const run = path.join(c.claudeDir, "projects", "proj", "s1", "subagents", "workflows", "wf_1");
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, "agent-b.jsonl"), JSON.stringify(reply("r4", "2026-12-19T02:00:00Z")) + "\n");
  fs.writeFileSync(path.join(run, "journal.jsonl"), JSON.stringify(reply("r5", "2026-12-19T03:00:00Z")) + "\n");
  const { days } = await c.count(NOW);
  expect(days["2026-12-18"]).toMatchObject({ started: 1, active: 1, subagents: 1 });
  expect(days["2026-12-19"]).toMatchObject({ started: 0, active: 1, subagents: 1, tokens: { [MODEL]: { written: 2 } } });
});

test("a session with no reply is none: neither a prompt alone nor a line Claude Code made up counts", async () => {
  const c = counter();
  const { id: _id, usage: _usage, ...made } = reply("x", "2026-12-19T10:00:00Z", { model: "<synthetic>" }).message;
  c.lead("s1", [line.user(c.home, "hi"), { ...reply("x", "2026-12-19T10:00:00Z"), message: made }]);
  expect(await c.count(NOW)).toMatchObject({ days: {}, readable: true, completeFrom: null });
});

test("a script's run adds its tokens and nothing else, unless a person went on with it", async () => {
  const c = counter();
  const script = { entrypoint: "sdk-cli", calls: [edit(path.join(gitRepo(path.join(c.home, "repo")), "a.ts")), { id: "k", name: "Skill", input: { skill: "x" } }] };
  const file = c.lead("s1", [reply("r1", "2026-12-18T10:00:00Z", script), at("2026-12-18T10:00:01Z", line.result(c.home, "k", {})), at("2026-12-18T10:00:01Z", line.result(c.home, "e1", {}))]);
  agent(c.home, "s1", "a1", {}, [reply("r2", "2026-12-18T11:00:00Z", { entrypoint: "sdk-cli" })]);
  const before = await c.count(NOW);
  expect(sum(before)).toEqual({ started: 0, active: 0, subagents: 0, written: 2, newRead: 20, reRead: 200, skills: 0, conflicts: 0, unplaced: 0 });
  expect(before.days["2026-12-18"]!.repos).toEqual({});
  c.append(file, reply("r3", "2026-12-19T10:00:00Z"));
  expect(sum(await c.count(NOW))).toMatchObject({ started: 1, active: 2, subagents: 1, skills: 1 });
});

test("a session driven from the floor is a person's, and stays one after the runner has forgotten it", async () => {
  const c = counter();
  c.lead("s1", [reply("r1", "2026-12-18T10:00:00Z", { entrypoint: "sdk-cli" })]);
  const registry = path.join(c.claudeDir, "isoplan", "runner", "processes.json");
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  fs.writeFileSync(registry, JSON.stringify({ version: 1, processes: [{ kind: "driven", pid: null, session: "claude-code:s1", folder: "x", driven: { office: "wss://office" } }] }));
  expect(sum(await c.count(NOW)).started).toBe(1);
  fs.writeFileSync(registry, JSON.stringify({ version: 1, processes: [] }));
  expect(sum(await c.count(NOW)).started).toBe(1);
});

test("a session driven from the floor that came and went between two counts is a person's, and one no person drove is not", async () => {
  const c = counter();
  for (const id of ["driven", "task", "builder"]) c.lead(id, [reply(id, "2026-12-18T10:00:00Z", { entrypoint: "sdk-cli" })]);
  await recordDrivenSession(profileDir(c.claudeDir), "claude-code:driven", new Date(NOW));
  const registry = path.join(c.claudeDir, "isoplan", "runner", "processes.json");
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  const held = (id: string, driven: object) => ({ kind: "driven", pid: null, session: `claude-code:${id}`, folder: "x", driven: { office: "wss://office", ...driven } });
  fs.writeFileSync(registry, JSON.stringify({ version: 1, processes: [held("task", { task: "t1" }), held("builder", { builder: { employee: "e1", model: "m" } })] }));
  expect(sum(await c.count(NOW)).started).toBe(1);
});

test("what Isoplan starts for itself counts nowhere, its tokens included", async () => {
  const c = counter();
  const clones = path.join(c.home, "clones");
  fs.mkdirSync(path.join(c.claudeDir, "isoplan"), { recursive: true });
  fs.writeFileSync(path.join(c.claudeDir, "isoplan", "clones-folders.json"), JSON.stringify([clones]));
  const folders = [path.join(c.claudeDir, "isoplan", "experts", "docs", "read"), path.join(c.claudeDir, "isoplan", "employees", "mail"), path.join(clones, "experts", "x"), path.join(clones, "employees", "y")];
  folders.forEach((cwd, i) => {
    c.lead(`own${i}`, [line.user(cwd, "hi"), reply(`r${i}`, "2026-12-19T10:00:00Z", { cwd, entrypoint: "sdk-cli" })]);
    agent(c.home, `own${i}`, "a", {}, [reply(`a${i}`, "2026-12-19T10:00:00Z", { cwd })]);
  });
  expect((await c.count(NOW)).days).toEqual({});
  expect((await c.count(NOW)).days).toEqual({});
});

test("a skill counts when it was called without an error, or typed by a person", async () => {
  const c = counter();
  const typed = (uuid: string, text: string, origin?: unknown) => ({ type: "user", uuid, timestamp: "2026-12-19T09:00:00Z", ...(origin ? { origin } : {}), message: { content: text } });
  const file = c.lead("s1", [
    typed("u1", "<command-message>plan</command-message>\n<command-name>/plan</command-name>", { kind: "human" }),
    typed("u2", "<command-name>/model</command-name>\n<command-message>model</command-message>", { kind: "human" }),
    typed("u3", "<command-message>w</command-message>\n<command-name>w</command-name>"),
    typed("u4", "<command-message>w</command-message>\n<command-name>/w</command-name>", { kind: "plugin" }),
    reply("r1", "2026-12-19T10:00:00Z", { calls: [{ id: "good", name: "Skill", input: { skill: "grilling" } }, { id: "bad", name: "Skill", input: { skill: "missing" } }] }),
  ]);
  await c.count(NOW);
  // The results come after a count, one of them the next day.
  c.append(file, at("2026-12-20T00:00:01Z", line.result(c.home, "good", {})), at("2026-12-20T00:00:02Z", line.result(c.home, "bad", {}, 0, true)));
  const { days } = await c.count(NOW);
  expect(days["2026-12-19"]!.skills).toEqual({ plan: 1, grilling: 1 });
  expect(days["2026-12-20"]).toBeUndefined();
});

test("each possible-conflict note an agent was given counts, the lead's and a subagent's, and no other note", async () => {
  const c = counter();
  const notes = (uuid: string, ...content: string[]) => ({ type: "attachment", uuid, timestamp: "2026-12-19T10:00:01Z", attachment: { type: "hook_additional_context", content } });
  c.lead("s1", [reply("r1", "2026-12-19T10:00:00Z"), notes("n1", "Possible conflict: a.ts was also edited 2m ago by Bea's lead", "Possible conflict: b.ts was also edited 3m ago by Bea's lead", "Isoplan: welcome")]);
  agent(c.home, "s1", "a", {}, [reply("r2", "2026-12-19T10:00:00Z"), notes("n2", "Possible conflict: c.ts was also edited 2m ago by Bea's lead")]);
  expect((await c.count(NOW)).days["2026-12-19"]!.conflicts).toBe(3);
});

test("a session counts once in each repo its agents edited, on the first day, through a tool or the shell", async () => {
  const c = counter();
  const app = gitRepo(path.join(c.home, "app"));
  fs.writeFileSync(path.join(app, ".git", "config"), '[core]\n\tbare = false\n[remote "up"]\n\turl = https://github.com/x/y\n[remote "origin"]\n\turl = git@github.com:Ana/App.git\n');
  const other = gitRepo(path.join(c.home, "other"));
  const tree = gitWorktree(app, path.join(c.home, "tree"), "tree", "b");
  c.lead("s1", [
    ...did("r1", "2026-12-17T10:00:00Z", { calls: [{ id: "b", name: "Bash", input: { command: "echo hi > notes.txt" } }], cwd: other }),
    ...did("r2", "2026-12-18T10:00:00Z", { calls: [edit(path.join(app, "not", "yet", "there.ts")), { id: "rd", name: "Read", input: { file_path: path.join(c.home, "read-only", "x") } }] }),
    ...did("r3", "2026-12-19T10:00:00Z", { calls: [edit(path.join(app, "b.ts"))] }),
  ]);
  agent(c.home, "s1", "a", {}, [...did("r4", "2026-12-18T09:00:00Z", { calls: [edit(path.join(tree, "c.ts"))] })]);
  const { days } = await c.count(NOW);
  expect(Object.keys(days["2026-12-17"]!.repos)).toEqual([expect.stringMatching(/^local:/)]);
  expect(days["2026-12-18"]!.repos).toEqual({ "github.com/ana/app": 1 });
  expect(days["2026-12-19"]!.repos).toEqual({});
  expect(sum(await c.count(NOW)).unplaced).toBe(0);
});

test("an edit in a deleted worktree is placed by what was remembered of it; with nothing remembered its session is unplaced", async () => {
  const c = counter();
  const app = gitRepo(path.join(c.home, "app"));
  fs.writeFileSync(path.join(app, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/ana/app.git\n');
  const gone = path.join(c.home, "trees", "gone");
  const seen = gitWorktree(app, path.join(c.home, "trees", "seen"), "seen", "b");
  fs.mkdirSync(path.join(c.claudeDir, "isoplan", "runner"), { recursive: true });
  fs.writeFileSync(path.join(c.claudeDir, "isoplan", "runner", "checkouts.json"), JSON.stringify({ [process.platform === "win32" ? gone.replace(/\\/g, "/").toLowerCase() : gone]: app }));
  c.lead("byRunner", [...did("r1", "2026-12-18T10:00:00Z", { calls: [edit(path.join(gone, "src", "a.ts"))] })]);
  c.lead("byCount", [...did("r2", "2026-12-18T10:00:00Z", { calls: [edit(path.join(seen, "a.ts"))] })]);
  await c.count(NOW);
  fs.rmSync(seen, { recursive: true });
  c.lead("later", [...did("r3", "2026-12-18T10:00:00Z", { calls: [edit(path.join(seen, "src", "b.ts"))] })]);
  c.lead("lost", [...did("r4", "2026-12-18T10:00:00Z", { calls: [edit(path.join(c.home, "trees", "unknown", "a.ts"))] })]);
  c.lead("half", [...did("r5", "2026-12-18T10:00:00Z", { calls: [edit(path.join(c.home, "trees", "unknown", "a.ts")), edit(path.join(app, "a.ts"), "e2")] })]);
  const day = (await c.count(NOW)).days["2026-12-18"]!;
  expect(day.repos).toEqual({ "github.com/ana/app": 4 });
  expect(day.unplaced).toBe(1);
});

test("an edit that was refused or failed isn't one; a command that ran and failed may have written its files first, a refused one hasn't", async () => {
  const c = counter();
  const [refused, failed, blocked, ran] = ["refused", "failed", "blocked", "ran"].map((name) => gitRepo(path.join(c.home, name))) as [string, string, string, string];
  const shell = { calls: [{ id: "b", name: "Bash", input: { command: "echo hi > notes.txt && false" } }] };
  c.lead("s1", [
    ...did("r1", "2026-12-17T10:00:00Z", { calls: [edit(path.join(refused, "a.ts"))] }, "Permission to use Edit has been denied."),
    ...did("r2", "2026-12-17T10:01:00Z", { calls: [edit(path.join(failed, "a.ts"))] }, "<tool_use_error>File has not been read yet.</tool_use_error>"),
    ...did("r3", "2026-12-17T10:02:00Z", { ...shell, cwd: blocked }, "Permission to use Bash has been denied."),
  ]);
  const none = (await c.count(NOW)).days["2026-12-17"]!;
  expect([none.started, none.repos, none.unplaced]).toEqual([1, {}, 0]);
  c.lead("s2", did("r4", "2026-12-18T10:00:00Z", { ...shell, cwd: ran }, "Exit code 1\nhi"));
  expect(Object.values((await c.count(NOW)).days["2026-12-18"]!.repos)).toEqual([1]);
});

test("an edit counts on the day of its call once its result is there, which can be after a count", async () => {
  const c = counter();
  const [call, result] = did("r1", "2026-12-18T10:00:00Z", { calls: [edit(path.join(gitRepo(path.join(c.home, "repo")), "a.ts"))] });
  const file = c.lead("s1", [call!]);
  expect((await c.count(NOW)).days["2026-12-18"]!.repos).toEqual({});
  c.append(file, { ...result!, timestamp: "2026-12-19T10:00:00Z" });
  expect(Object.values((await c.count(NOW)).days["2026-12-18"]!.repos)).toEqual([1]);
});

test("days outlive their transcripts, one that comes back adds only what is new, and a missing projects folder loses nothing", async () => {
  const c = counter();
  const file = c.lead("s1", [reply("r1", "2026-12-18T10:00:00Z", { written: 3 })]);
  const { days } = await c.count(NOW);
  const text = fs.readFileSync(file, "utf8");
  fs.rmSync(file);
  expect((await c.count("2026-12-21T12:00:00Z")).days).toEqual(days);
  const late = await c.count("2027-02-01T12:00:00Z");
  expect(late.days).toEqual(days);
  expect((late.state as { sessions: object }).sessions).toEqual({});
  fs.writeFileSync(file, text + JSON.stringify(reply("r2", "2027-02-01T10:00:00Z")) + "\n");
  expect(sum(await c.count("2027-02-01T12:00:00Z"))).toMatchObject({ started: 1, active: 2, written: 4 });
  fs.renameSync(path.join(c.claudeDir, "projects"), path.join(c.claudeDir, "away"));
  expect(sum(await c.count("2027-02-02T12:00:00Z"))).toMatchObject({ started: 1, active: 2, written: 4 });
});

test.each([
  ["no id", (m: Record<string, unknown>) => delete m.id],
  ["no usage", (m: Record<string, unknown>) => delete m.usage],
  ["usage under other names", (m: Record<string, unknown>) => (m.usage = { in: 1, out: 2 })],
])("a reply in a shape it doesn't know (%s) stops the count before its day, and it goes on once the line can be read", async (_, spoil) => {
  const c = counter();
  c.lead("s1", [reply("r1", "2026-12-17T10:00:00Z", { written: 2 })]);
  const odd = reply("r2", "2026-12-18T10:00:00Z");
  spoil(odd.message as unknown as Record<string, unknown>);
  const file = c.lead("s2", [reply("r0", "2026-12-17T11:00:00Z"), odd, reply("r3", "2026-12-19T10:00:00Z")]);
  for (let i = 0; i < 2; i++) {
    const u = await c.count(NOW);
    expect(u.readable).toBe(false);
    expect(Object.keys(u.days)).toEqual(["2026-12-17"]);
  }
  // Standing in for a later version that knows the line: the line itself is mended, after the read position.
  fs.writeFileSync(file, [reply("r0", "2026-12-17T11:00:00Z"), reply("r2", "2026-12-18T10:00:00Z"), reply("r3", "2026-12-19T10:00:00Z")].map((l) => JSON.stringify(l) + "\n").join(""));
  const u = await c.count(NOW);
  expect(u.readable).toBe(true);
  expect(sum(u)).toMatchObject({ started: 2, written: 5 });
});

test("it says which days it couldn't read: from the line it stopped on to the file's last write, and those it leaves out of the count for it", async () => {
  const c = counter();
  const odd = reply("r2", "2026-12-14T10:00:00Z");
  delete (odd.message as unknown as Record<string, unknown>).usage;
  const file = c.lead("s1", [reply("r1", "2026-12-13T10:00:00Z"), odd]);
  fs.utimesSync(file, new Date("2026-12-15T10:00:00Z"), new Date("2026-12-15T10:00:00Z"));
  c.lead("s2", [reply("r3", "2026-12-15T10:00:00Z"), reply("r4", "2026-12-18T10:00:00Z")]);
  const { readable, unread, days } = await c.count(NOW);
  expect([readable, Object.keys(days)]).toEqual([false, ["2026-12-13"]]);
  expect(unread).toEqual([{ from: "2026-12-14", to: "2026-12-15" }, { from: "2026-12-18", to: "2026-12-18" }]);
});

test("a reply with no time, and a file that is no transcript at all, are shapes it doesn't know", async () => {
  const { timestamp: _t, ...timeless } = reply("r1", NOW);
  for (const l of [timeless, "reply 1, 5 tokens"]) {
    const c = counter();
    const file = c.lead("s1", [l]);
    fs.utimesSync(file, new Date(NOW), new Date(NOW));
    expect((await c.count(NOW)).readable).toBe(false);
  }
});

test("the count is complete from as far back as Claude Code keeps transcripts, never moves back, and moves on after a long pause", async () => {
  const c = counter();
  c.lead("old", [reply("r1", "2026-10-01T10:00:00Z"), reply("r2", "2026-12-18T10:00:00Z")]);
  expect((await c.count(NOW)).completeFrom).toBe("2026-11-21");
  fs.writeFileSync(path.join(c.claudeDir, "settings.json"), JSON.stringify({ cleanupPeriodDays: 90 }));
  expect((await c.count("2026-12-21T12:00:00Z")).completeFrom).toBe("2026-11-21");
  fs.writeFileSync(path.join(c.claudeDir, "settings.json"), JSON.stringify({ cleanupPeriodDays: 10 }));
  expect((await c.count("2026-12-25T12:00:00Z")).completeFrom).toBe("2026-11-21");
  expect((await c.count("2027-01-20T12:00:00Z")).completeFrom).toBe("2027-01-11");
});

test("a count out of time anywhere goes on from there, and ends with what one count of the whole gives", async () => {
  const [often, once] = [counter(), counter()];
  const day = (i: number) => `2026-12-1${i}T10:00:00Z`;
  for (const c of [often, once]) {
    const repo = gitRepo(path.join(c.home, "repo"));
    fs.writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/ana/tides.git\n');
    for (const s of ["a", "b"]) c.lead(s, [1, 2, 3].flatMap((i) => did(`${s}${i}`, day(i + 4), { written: i, calls: [edit(path.join(repo, "x.ts"), `${s}${i}`)] })));
    agent(c.home, "b", "agent-1", {}, [reply("g1", day(6), { written: 9 })]);
  }
  const all = await once.count(NOW);
  let counts = 0;
  for (let isCut = true; isCut; counts++) {
    let asked = 0;
    isCut = false;
    // One line a count.
    const now = await often.count(NOW, () => ++asked > 1 && (isCut = true));
    // Until it is through, it says no day is complete.
    expect(now.completeFrom === null).toBe(isCut);
    if (!isCut) expect([now.days, now.completeFrom]).toEqual([all.days, all.completeFrom]);
  }
  expect(counts).toBeGreaterThan(5);
});

test("with a longer clean-up period set lately, an old session carried on last week doesn't make the days since it began complete", async () => {
  const c = counter();
  fs.writeFileSync(path.join(c.claudeDir, "settings.json"), JSON.stringify({ cleanupPeriodDays: 365 }));
  const written = (file: string, when: string) => fs.utimesSync(file, new Date(when), new Date(when));
  const old = c.lead("s1", [reply("r1", "2026-02-01T10:00:00Z"), reply("r2", "2026-12-15T10:00:00Z")]);
  written(old, "2026-12-15T10:00:00Z");
  // Its subagent's transcript is as old as its beginning, and there only because its lead's is.
  written(agent(c.home, "s1", "agent-1", {}, [reply("g1", "2026-02-01T10:00:00Z")]), "2026-02-01T10:00:00Z");
  expect((await c.count(NOW)).completeFrom).toBe("2026-11-21");
});
