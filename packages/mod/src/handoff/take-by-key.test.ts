// A take by one key, against a stand-in office and real git repos: what the person reads, what their
// agent is told, and that a take they gave up on, or that is late, leaves their folder as it was.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { HAD_TURNS } from "../runner/take-in-session.js";
import { codingAgentCall } from "./coding-agent-call.js";
import { git, remoteAndClone } from "./fixture.js";
import { createRunGit, type RunGit } from "./git.js";
import { connectedComputer, standInOffice } from "./office-fixture.js";
import { takeByKey, type TakeByKeyAsked } from "./take-by-key.js";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** Sam's handover, waiting in the office for the person of a new Codex session in a clone of its repo. */
async function handoverWaiting({ handoff = {} as object, refuses = undefined as string | undefined, seconds = 110, run = createRunGit() as RunGit, plugin = modDir } = {}) {
  const root = tempRoot();
  const { remote, clone } = remoteAndClone(root);
  const giver = remoteAndClone(root, "giver").clone;
  git(giver, "switch", "-q", "-c", "isoplan/handoff/h9");
  fs.writeFileSync(path.join(giver, "app.js"), "console.log(9);\n");
  git(giver, "commit", "-aqm", "work in progress");
  git(giver, "push", "-q", "origin", "isoplan/handoff/h9");
  const project = (await candidatesOf(clone, machineHomeIo(12))).projects[0]!.id;
  const office = await standInOffice({
    room: () => ({ project, repos: [{ path: ".", remote }] }),
    answers: { take: () => ({ type: "handoff", handoff: { id: "h9", title: "Refund button", brief: "Goal: the refund button.", repos: [{ path: ".", remote, branch: "isoplan/handoff/h9", commit: git(giver, "rev-parse", "HEAD") }], ...handoff } }) },
    ...(refuses && { refuses }),
  });
  closers.push(office.close);
  const env = connectedComputer(root, [{ label: "Shop", server: office.server, repos: [project] }]);
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR!, "isoplan", "runner.json"), JSON.stringify({ takeByKeySeconds: seconds }));
  const call = await codingAgentCall({ source: "codex", session: "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f", folder: clone, editedFiles: [], modDir: plugin, officeTakes: async () => true, env, run });
  const take = (more: Partial<TakeByKeyAsked> = {}) => takeByKey(call, { code: "ABCD-EFGH", from: "Sam", waiting: true, hadTurns: false, ...more });
  const branch = () => git(clone, "branch", "--show-current");
  return { office, clone, take, branch, types: () => office.heard.map((m) => m.type) };
}

test("one key takes the handover: a line for the person, and for their agent the brief, told that the key was no message", async () => {
  const s = await handoverWaiting();
  const taken = await s.take();
  expect(taken).toEqual({ taken: true, handoff: "h9", line: "Took over Sam's handover · Refund button", brief: expect.stringContaining("The brief:\n\nGoal: the refund button.") });
  const { brief } = taken as Extract<typeof taken, { taken: true }>;
  expect(brief.startsWith(fs.readFileSync(path.join(modDir, "prompts", "taken-by-key.md"), "utf8").replaceAll("\r\n", "\n").trim())).toBe(true);
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.types()).toEqual(["hello", "take", "taken"]);
}, 60000);

test("the line says it is their own handover, or a new task, and holds nothing a terminal would act on", async () => {
  const own = await handoverWaiting({ handoff: { title: undefined } });
  expect(await own.take({ from: null })).toMatchObject({ line: "Took over your own handover" });
  const task = await handoverWaiting({ handoff: { task: "Build the export.", title: "Export\u001b[31m page" } });
  expect(await task.take({ from: "Sam\n\u202Eeve" })).toMatchObject({ line: "Started the new task in Sam eve's handover · Export [31m page", brief: expect.stringContaining("Your task:\n\nBuild the export.") });
}, 60000);

test("a handover that isn't waiting any more, or a session that has had a turn or may have, asks the office nothing", async () => {
  const s = await handoverWaiting();
  expect(await s.take({ waiting: false })).toEqual({ taken: false, line: "This handover isn't waiting for you any more." });
  for (const hadTurns of [true, null]) expect(await s.take({ hadTurns })).toEqual({ taken: false, line: HAD_TURNS });
  expect([s.office.asked, s.office.heard]).toEqual([[], []]);
}, 60000);

test("given up on, or late, before the code is used: the office is never asked for it, so it still waits", async () => {
  const gone = new AbortController();
  gone.abort();
  const s = await handoverWaiting();
  expect(await s.take({ signal: gone.signal })).toMatchObject({ taken: false });
  const late = await handoverWaiting({ seconds: 0.001 });
  expect(await late.take()).toEqual({ taken: false, line: "The handover wasn't taken: checking it took too long, so it still waits for you. Try again." });
  for (const each of [s, late]) {
    expect(each.types()).toEqual([]);
    expect(each.branch()).toBe("main");
  }
}, 60000);

test("given up on while its branch is fetched: the folder stays as it was, and the office is told, so it puts the handover back", async () => {
  const gone = new AbortController();
  const real = createRunGit();
  const s = await handoverWaiting({
    run: async (args, o) => {
      if (args[0] === "fetch") gone.abort();
      return real(args, o);
    },
  });
  expect(await s.take({ signal: gone.signal })).toEqual({ taken: false, line: expect.stringContaining("the handover wasn't taken: it waits for you again, under a new take code.") });
  expect(s.branch()).toBe("main");
  expect(s.office.heard.at(-1)).toMatchObject({ type: "taken", handoff: "h9", failures: [{ step: "checkout" }] });
}, 60000);

test("an update of the plugin that takes its folder away while the branch is fetched doesn't lose the brief", async () => {
  // Codex removes the running version's folder as it updates the plugin.
  const copyOf = (files: string[]) => {
    const plugin = path.join(tempRoot(), "plugin");
    for (const file of files) fs.cpSync(path.join(modDir, file), path.join(plugin, file), { recursive: true });
    return plugin;
  };
  const DEFAULTS = ["config.json", "runner.json", "secret-patterns.json"];
  const plugin = copyOf([...DEFAULTS, "prompts"]);
  const real = createRunGit();
  const s = await handoverWaiting({
    plugin,
    run: async (args, o) => {
      if (args[0] === "fetch") fs.rmSync(plugin, { recursive: true, force: true });
      return real(args, o);
    },
  });
  expect(await s.take()).toMatchObject({ taken: true, brief: expect.stringContaining("Goal: the refund button.") });
  expect(s.branch()).toBe("isoplan/handoff/h9");
  // With the text gone before the take, the code isn't used.
  const none = await handoverWaiting({ plugin: copyOf(DEFAULTS) });
  expect(await none.take()).toMatchObject({ taken: false });
  expect(none.types()).toEqual([]);
}, 60000);

test("a computer that isn't paired is told so as the person reads it, with nothing left for an agent to pass on", async () => {
  const s = await handoverWaiting({ refuses: "not-paired" });
  const told = await s.take();
  expect(told).toEqual({ taken: false, line: expect.stringMatching(/^This computer needs pairing with the office first: .* under the prompt or with your next one\. Open it, approve it/) });
  expect(told.line).not.toContain("your person");
}, 60000);
