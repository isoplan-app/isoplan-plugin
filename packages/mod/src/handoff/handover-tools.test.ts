// The handover commands as the tools a Codex session calls: against a stand-in office and real git
// repos, what reaches the office, and that everything they say is worded for Codex and for a tool.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_HANDOFF_SUMMARY_LENGTH, MAX_HANDOFF_TITLE_LENGTH, MAX_TASK_LENGTH } from "@isoplan/protocol";
import { afterEach, expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { colleagueSessionsPath, createColleagueSessions } from "../multiplayer/colleague-sessions.js";
import { createOwnerSessions, ownerSessionsPath } from "../multiplayer/owner-sessions.js";
import { codingAgentCall } from "./coding-agent-call.js";
import { git, remoteAndClone } from "./fixture.js";
import type { HandoverCall } from "./handover-call.js";
import { handOverTool, prepareHandoverTool, takeHandoverTool } from "./handover-tools.js";
import { connectedComputer, standInOffice, type StandInOffice } from "./office-fixture.js";
import { prepareFolder } from "./prepare-folder.js";
import { handoffDir } from "./take.js";
import { takenOffice } from "./taken-office.js";

const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";
// Split, so no key-shaped string sits in the source.
const KEY = "AKIA" + "IOSFODNN7EXAMPLE";
const WRITTEN = { title: "Refund button", summary: "Finish the refund button.", brief: "Goal: the refund button." };

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const SAYS_READY = {
  "hand-over-check": (m: Record<string, unknown>) => ({ type: "hand-over-ready", handoff: m.handoff, to: { id: "claude:sam", name: "Sam" } }),
  "hand-over": (m: Record<string, unknown>) => ({ type: "handed-over", handoff: (m.handoff as { id: string }).id, to: { id: "claude:sam", name: "Sam" }, code: "ABCD-EFGH" }),
};

const projectOf = async (folder: string) => (await candidatesOf(folder, machineHomeIo(12))).projects[0]!.id;

/** A clone with a change in it, on a computer connected to an office that takes it; `call` is a Codex session's in it. */
async function codexSession(o: Parameters<typeof standInOffice>[0] = { answers: SAYS_READY }, { takes = true as boolean | null, isUnpaired = false } = {}) {
  const root = tempRoot();
  const { remote, clone } = remoteAndClone(root);
  fs.writeFileSync(path.join(clone, "app.js"), "console.log(2);\n");
  const office = await standInOffice(o);
  closers.push(office.close);
  const project = await projectOf(clone);
  const env = connectedComputer(root, [{ label: "Shop", server: office.server, repos: [project] }]);
  const callWith = (more: Partial<Parameters<typeof codingAgentCall>[0]> = {}) => codingAgentCall({ source: "codex", session: THREAD, folder: clone, editedFiles: [], modDir, officeTakes: async () => takes, isUnpaired: () => isUnpaired, env, ...more });
  return { root, remote, clone, office, project, env, callWith, call: await callWith() };
}

const idOf = (text: string) => /^Handoff id: (\S+)$/m.exec(text)![1]!;
const types = (office: StandInOffice) => office.heard.map((m) => m.type);

// What a Codex session is never told: the script's flags and names, and how things are done in Claude Code alone.
const NOT_FOR_CODEX = /--[a-z]|hand-over again|run prepare|\/isoplan:|Claude Code|status line|\/add-dir/;

test("a Codex session prepares, writes and hands over with tools alone: as itself, with its changes, title, summary and brief, and both agents' take commands to pass on", async () => {
  const s = await codexSession();
  const prepared = await prepareHandoverTool(s.call, { to: "Sam" });
  expect(prepared.failed).toBeUndefined();
  const id = idOf(prepared.text);
  closers.push(() => fs.rmSync(prepareFolder(id), { recursive: true, force: true }));
  expect(prepared.text).toContain(`Branch: isoplan/handoff/${id}, made from main in`);
  expect(prepared.text).toContain("call hand_over with this handoff id");
  expect(prepared.text).not.toMatch(NOT_FOR_CODEX);
  // Nothing has left yet.
  expect([s.office.asked, s.office.heard]).toEqual([[], []]);

  const told = await handOverTool(s.call, { id, to: "Sam", ...WRITTEN });
  expect(told).toEqual({ text: `Handed over to Sam, on isoplan/handoff/${id}. Sam takes it with $isoplan:take ABCD-EFGH in Codex, or /isoplan:take ABCD-EFGH in Claude Code, in their clone of clone; a new session there also offers it beside the prompt, and the floor shows it. Sam can also open ${s.office.server.replace("ws:", "http:").replace("data-layer", "")}handover?id=${id}.` });
  expect(types(s.office)).toEqual(["hello", "hand-over-check", "hand-over"]);
  expect(s.office.heard[0]).toMatchObject({ source: "codex", session: `codex:${THREAD}`, account: { id: "claude:4f9c", name: "Ada" }, project: { id: s.project }, machine: { name: os.hostname() } });
  const { handoff } = s.office.heard[2] as unknown as { handoff: { brief: string } };
  expect(handoff).toMatchObject({ id, title: WRITTEN.title, summary: WRITTEN.summary });
  expect(handoff.brief).toMatch(/^Goal: the refund button\.\n\nHanded over by Isoplan on the branch/);
  expect(git(s.remote, "show", `isoplan/handoff/${id}:app.js`)).toBe("console.log(2);");
  // The folder made for it goes once it is sent.
  expect(fs.existsSync(prepareFolder(id))).toBe(false);
}, 60000);

test("a spin-off's task given when it was prepared goes with the hand-over, though it isn't given again", async () => {
  const s = await codexSession();
  const prepared = await prepareHandoverTool(s.call, { to: "me", task: "Build the export." });
  expect(prepared.text).toContain("The new task:\n\nBuild the export.");
  expect(prepared.text).toContain("for a new session of this same person's");
  expect(prepared.text).not.toMatch(/task\.md|Task file/);
  const id = idOf(prepared.text);
  const told = await handOverTool(s.call, { id, to: "me", ...WRITTEN });
  expect(told.text).toMatch(/^Spun off, with its new task, to a new session of yours/);
  expect(s.office.heard.slice(1)).toMatchObject([{ task: "Build the export." }, { handoff: { task: "Build the export." } }]);
}, 60000);

test("the hand-over is made from the worktree the session last edited in, by the list of files it is given", async () => {
  const s = await codexSession();
  const beside = path.join(s.root, "beside");
  git(s.clone, "worktree", "add", "-q", "-b", "feat/refund", beside);
  fs.writeFileSync(path.join(beside, "app.js"), "console.log(3);\n");
  // The newest first: a file in no repo is passed over.
  const call = await s.callWith({ editedFiles: [path.join(s.root, "notes.txt"), path.join(beside, "app.js"), path.join(s.clone, "app.js")] });
  const told = await handOverTool(call, { id: "h1", to: "Sam", ...WRITTEN });
  expect(told.failed).toBeUndefined();
  expect(git(s.remote, "show", "isoplan/handoff/h1:app.js")).toBe("console.log(3);");
}, 60000);

test("a title, a summary or a brief that still has its label, or all three written as one text, are read as meant", async () => {
  const s = await codexSession();
  const sent = async (id: string, written: object) => {
    expect((await handOverTool(s.call, { id, to: "Sam", ...written })).failed).toBeUndefined();
    const { handoff } = s.office.heard.at(-1) as unknown as { handoff: { title: string; summary: string; brief: string } };
    return { ...handoff, brief: handoff.brief.split("\n\nHanded over by Isoplan")[0] };
  };
  expect(await sent("h1", { title: "Title: Refund button", summary: "**Summary:** Finish the refund button.", brief: WRITTEN.brief })).toMatchObject(WRITTEN);
  expect(await sent("h2", { brief: `Title: ${WRITTEN.title}\nSummary: ${WRITTEN.summary}\n\n${WRITTEN.brief}` })).toMatchObject(WRITTEN);
  // A brief may open with a summary of its own.
  expect(await sent("h3", { ...WRITTEN, brief: "Summary: two files are left.\n\nGoal: them." })).toMatchObject({ summary: WRITTEN.summary, brief: "Summary: two files are left.\n\nGoal: them." });
}, 60000);

test("a hand-over that can't go says why in a tool's words, one reason at a time and always the same first, with nothing pushed or told to an office", async () => {
  const s = await codexSession();
  const bad = [
    [{}, "Give the handoff id that prepare_handover answered with as id"],
    [{ id: "H 1" }, `"H 1" isn't a handoff id.`],
    [{ id: "h1", to: "a;b" }, `"a;b" isn't a name to hand over to`],
    [{ id: "h1", to: "Sam", push_anyway: ["abc"] }, "push_anyway takes the held commit's full hash"],
    [{ id: "h1", to: "Sam" }, "There is no title."],
    [{ id: "h1", to: "Sam", title: "x".repeat(MAX_HANDOFF_TITLE_LENGTH + 1) }, `The title is ${MAX_HANDOFF_TITLE_LENGTH + 1} characters long`],
    [{ id: "h1", to: "Sam", title: "Refund button" }, "There is no summary for people. Give one or two plain sentences, with no file paths or jargon, saying what Sam will be doing"],
    [{ id: "h1", to: "Sam", title: "Refund button", summary: "x".repeat(MAX_HANDOFF_SUMMARY_LENGTH + 1) }, `The summary is ${MAX_HANDOFF_SUMMARY_LENGTH + 1} characters long`],
    [{ id: "h1", to: "Sam", ...WRITTEN, brief: " " }, "There is no brief"],
    [{ id: "h1", to: "Sam", ...WRITTEN, task: " " }, "The task is empty."],
    [{ id: "h1", to: "Sam", ...WRITTEN, task: "x".repeat(MAX_TASK_LENGTH + 1) }, `The task is ${MAX_TASK_LENGTH + 1} characters long`],
    [{ id: "h1", to: "Sam", ...WRITTEN, office: "Nope" }, `"Nope" isn't one of the offices`],
    [{ id: "h1", to: "Sam", ...WRITTEN, push_anyway: ["a".repeat(40), `api=${"b".repeat(40)}`] }, "push_anyway names api, which this doesn't hand over"],
    [{ id: "h1", to: "Sam", ...WRITTEN, brief: `Goal: use ${KEY}` }, `The brief wasn't sent: it matches the secret pattern "AWS access key id". Take that out of the title, the summary or the brief and call hand_over again.`],
    [{ id: "h1", to: "Sam", ...WRITTEN, task: `Use ${KEY}` }, "Take that out of the task and call hand_over again."],
  ] as const;
  for (const [input, why] of bad) {
    const told = await handOverTool(s.call, input as never);
    expect(told).toEqual({ text: expect.stringContaining(why), failed: true });
    expect(told.text).not.toMatch(NOT_FOR_CODEX);
  }
  expect([s.office.asked, s.office.heard]).toEqual([[], []]);
  expect(git(s.remote, "branch", "--list", "isoplan/*")).toBe("");
}, 60000);

test("lines that look like a secret hold the push until the person says yes to those exact commits", async () => {
  const s = await codexSession();
  fs.writeFileSync(path.join(s.clone, "app.js"), `const key = "${KEY}";\n`);
  const held = await handOverTool(s.call, { id: "h1", to: "Sam", ...WRITTEN });
  expect(held).toEqual({ text: expect.stringMatching(/^Nothing was pushed: the lines the push would send to app\.js match a secret pattern\..* ask your person, and only on their yes call hand_over again with \["[0-9a-f]{40}"\] as push_anyway, to push those exact commits\.$/), failed: true });
  expect(held.text).not.toMatch(NOT_FOR_CODEX);
  expect(types(s.office)).not.toContain("hand-over");
  const commit = /[0-9a-f]{40}/.exec(held.text)![0];
  expect((await handOverTool(s.call, { id: "h1", to: "Sam", ...WRITTEN, push_anyway: [commit] })).failed).toBeUndefined();
  expect(git(s.remote, "rev-parse", "isoplan/handoff/h1")).toBe(commit);
}, 60000);

test("nothing of a Codex session goes to an office that doesn't take Codex's, or hasn't said yet whether it does", async () => {
  for (const [takes, why] of [
    [false, "The Shop office needs updating before it takes Codex sessions"],
    [null, "Isoplan isn't connected to the Shop office right now"],
  ] as const) {
    const s = await codexSession({ answers: SAYS_READY, room: () => ({ project: "x" }) }, { takes });
    for (const told of [await prepareHandoverTool(s.call, { to: "Sam" }), await handOverTool(s.call, { id: "h1", to: "Sam", ...WRITTEN }), await takeHandoverTool(s.call, { code: "ABCD-EFGH" })]) {
      expect(told).toEqual({ text: expect.stringContaining(why), failed: true });
    }
    expect([s.office.asked, s.office.heard]).toEqual([[], []]);
  }
}, 60000);

test("an office that ended this computer's pairing takes nothing either, and what is said is how to pair it, not to try again", async () => {
  const s = await codexSession({ answers: SAYS_READY, room: () => ({ project: "x" }) }, { takes: null, isUnpaired: true });
  for (const told of [await prepareHandoverTool(s.call, { to: "Sam" }), await handOverTool(s.call, { id: "h1", to: "Sam", ...WRITTEN }), await takeHandoverTool(s.call, { code: "ABCD-EFGH" })]) {
    expect(told).toEqual({ text: expect.stringContaining("This computer needs pairing with the office"), failed: true });
    expect(told.text).not.toMatch(/Try again in a moment/);
    expect(told.text).not.toMatch(NOT_FOR_CODEX);
  }
  expect([s.office.asked, s.office.heard]).toEqual([[], []]);
}, 60000);

test("a computer that isn't connected, isn't paired, has an old list, or a repo no office takes or two do, is told what to do in Codex", async () => {
  const s = await codexSession({ refuses: "not-paired" });
  const said = async (call: HandoverCall, office?: string) => {
    const told = await handOverTool(call, { id: "h1", to: "Sam", ...WRITTEN, ...(office && { office }) });
    expect(told.failed).toBe(true);
    expect(told.text).not.toMatch(NOT_FOR_CODEX);
    return told.text;
  };
  const with_ = (offices: Parameters<typeof connectedComputer>[1]) => s.callWith({ env: connectedComputer(tempRoot(), offices) });
  expect(await said(s.call)).toMatch(/^Nothing was pushed\. This computer needs pairing with the office .* under the prompt or with their next one\./);
  expect(await said(await with_([]))).toContain("press Connect Codex");
  const shop = { label: "Shop", server: s.office.server };
  expect(await said(await with_([{ ...shop, repos: [s.project], old: true }]))).toContain("Isoplan reads it again within a few minutes.");
  expect(await said(await with_([{ ...shop, repos: [] }]))).toContain("ask your person to open $isoplan:settings");
  const both = await with_([{ ...shop, repos: [s.project] }, { label: "Lab", server: "ws://127.0.0.1:9/lab", repos: [s.project] }]);
  expect(await said(both)).toBe("More than one office takes this repo: Shop, Lab. Ask which one to hand over in, then call this again with the one they pick as office.");
}, 60000);

test("a Codex session a colleague joined is handed over in their office alone, a colleague's own not at all, and none while the record of them is damaged, on a computer with two offices", async () => {
  const s = await codexSession();
  const root = tempRoot();
  const lab = "ws://127.0.0.1:9/lab";
  const env = connectedComputer(root, [{ label: "Shop", server: s.office.server, repos: [s.project] }, { label: "Lab", server: lab, repos: [s.project] }]);
  const claudeDir = path.join(root, "claude");
  const log = () => {};
  const inOffice = async (office: string) => (await handOverTool(await s.callWith({ env }), { id: "h1", to: "Sam", ...WRITTEN, office })).text;

  createOwnerSessions({ file: ownerSessionsPath(claudeDir), log }).live(THREAD, [lab]);
  await expect.poll(() => fs.existsSync(ownerSessionsPath(claudeDir))).toBe(true);
  expect(await inOffice("Shop")).toBe('A colleague joined this session in the office Lab, so what was said in it goes to no other: it can\'t be handed over in Shop. It can be in Lab: call this again with "Lab" as office.');

  await createColleagueSessions({ file: colleagueSessionsPath(claudeDir), log }).add({ session: THREAD, server: lab, owner: "Kim", at: "2026-12-29T10:00:00.000Z" });
  expect(await inOffice("Shop")).toBe("This session holds Kim's conversation, so it can't be handed over.");

  fs.writeFileSync(colleagueSessionsPath(claudeDir), "{ damaged");
  fs.writeFileSync(ownerSessionsPath(claudeDir), "{ damaged");
  expect(await inOffice("Shop")).toContain("can't tell now whether a colleague joined this session in another office");
  // Nothing of it reached the office, and nothing was pushed for it.
  expect([s.office.heard, git(s.remote, "branch", "--list", "isoplan/*")]).toEqual([[], ""]);
}, 60000);

test("a fork that may hold a colleague's conversation isn't handed over, and the agent is told what can be done", async () => {
  const s = await codexSession();
  const told = await handOverTool(await s.callWith({ mayBeACopy: true }), { id: "h1", to: "Sam", ...WRITTEN });
  expect(told).toMatchObject({ failed: true, text: expect.stringMatching(/copy of another one[^]*isn't handed over\. Try again in a minute\.[^]*hand the work over from the session it was copied from/) });
  expect((await prepareHandoverTool(await s.callWith({ mayBeACopy: true }), { to: "Sam" })).failed).toBe(true);
  expect(s.office.heard).toEqual([]);
}, 60000);

/** A handover from someone else's clone, pushed to the remote, and the office it waits in. */
async function waiting(handoff: object = {}) {
  let given: object = {};
  // The office is asked only later, once `s` is there.
  const s: Awaited<ReturnType<typeof codexSession>> = await codexSession({
    room: (code) => (code === "ABCD-EFGH" ? { project: s.project, repos: [{ path: ".", remote: s.remote }] } : null),
    answers: { take: () => ({ type: "handoff", handoff: given }) },
  });
  const giver = remoteAndClone(s.root, "giver").clone;
  git(giver, "switch", "-q", "-c", "isoplan/handoff/h9");
  fs.writeFileSync(path.join(giver, "app.js"), "console.log(9);\n");
  git(giver, "commit", "-aqm", "work in progress");
  git(giver, "push", "-q", "origin", "isoplan/handoff/h9");
  git(s.clone, "checkout", "-q", "--", "app.js");
  given = { id: "h9", title: "Refund button", brief: "Goal: the refund button.", repos: [{ path: ".", remote: s.remote, branch: "isoplan/handoff/h9", commit: git(giver, "rev-parse", "HEAD") }], ...handoff };
  return s;
}

test("a Codex session takes a handover by its code: checked out in its folder, with the brief, and its questions go to that office", async () => {
  const s = await waiting();
  const told = await takeHandoverTool(s.call, { code: "ABCD-EFGH" });
  expect(told.failed).toBeUndefined();
  expect(told.text).toMatch(/^You have taken Isoplan handoff h9, and this session has the work now\.\nThe repo at .* is now on isoplan\/handoff\/h9\.\n/);
  expect(told.text).toMatch(/through the Isoplan ask_earlier_session tool, before changing anything\.\n\nThe brief:\n\nGoal: the refund button\.$/);
  expect(told.text).not.toMatch(NOT_FOR_CODEX);
  expect(git(s.clone, "branch", "--show-current")).toBe("isoplan/handoff/h9");
  expect(fs.readFileSync(path.join(s.clone, "app.js"), "utf8")).toBe("console.log(9);\n");
  expect(s.office.heard).toMatchObject([{ type: "hello", source: "codex", session: `codex:${THREAD}` }, { type: "take", code: "ABCD-EFGH" }, { type: "taken", handoff: "h9", failures: [] }]);
  expect(await takenOffice(s.env.CLAUDE_CONFIG_DIR!, `codex:${THREAD}`)).toBe(s.office.server);
}, 60000);

test("a take refused here is told in Codex's words, and the handover still waits: the office is never asked for it", async () => {
  const s = await waiting();
  expect(await takeHandoverTool(s.call, { code: "nope" })).toMatchObject({ text: expect.stringContaining("That isn't a take code"), failed: true });
  expect(await takeHandoverTool(s.call, { code: "ZZZZ-ZZZZ" })).toMatchObject({ text: "The office server says: that take code is wrong", failed: true });
  const plain = path.join(s.root, "plain");
  fs.mkdirSync(plain);
  const elsewhere = await takeHandoverTool(await s.callWith({ folder: plain }), { code: "ABCD-EFGH" });
  expect(elsewhere.text).toMatch(/Open Codex in your clone of .* and run \$isoplan:take ABCD-EFGH there\./);
  expect(elsewhere.text).not.toMatch(NOT_FOR_CODEX);
  fs.writeFileSync(path.join(s.clone, "app.js"), "mine\n");
  expect(await takeHandoverTool(s.call, { code: "ABCD-EFGH" })).toMatchObject({ text: expect.stringContaining("has uncommitted changes to tracked files"), failed: true });
  expect(s.office.heard).toEqual([]);
}, 60000);

test("a long brief that can't be put in a file is given all the same, as the code is used by then", async () => {
  const brief = `START${"x".repeat(60000)}END`;
  const s = await waiting({ brief });
  // Something in the way of the file.
  fs.mkdirSync(path.join(handoffDir(s.env.CLAUDE_CONFIG_DIR!, "h9"), "brief.md"), { recursive: true });
  const { text, failed } = await takeHandoverTool(s.call, { code: "ABCD-EFGH" });
  expect(failed).toBeUndefined();
  expect(text).toMatch(/^The brief below is longer than this answer can be, and it couldn't be put in a file here \(EISDIR.*\), so its middle may be missing\./);
  expect(text).toContain("START");
  expect(text.endsWith("END")).toBe(true);
}, 60000);

test("a brief longer than Codex keeps of a tool's answer is given from its start, with the whole of it in a file", async () => {
  // Three bytes a character: the limit is counted in bytes.
  const brief = "確".repeat(20000) + "END";
  const s = await waiting({ brief });
  const { text } = await takeHandoverTool(s.call, { code: "ABCD-EFGH" });
  const { takenTextMaxBytes } = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as { takenTextMaxBytes: number };
  // Codex keeps 10,000 tokens, which it counts as 40,000 bytes.
  expect(takenTextMaxBytes).toBeLessThan(40000);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(takenTextMaxBytes);
  expect(text).not.toContain("\uFFFD");
  const file = path.join(handoffDir(s.env.CLAUDE_CONFIG_DIR!, "h9"), "brief.md");
  expect(text).toMatch(/確\n\nThat is only the start of the brief, which is long\./);
  expect(text.endsWith(`Read the whole of it in ${file} before you go on.`)).toBe(true);
  expect(fs.readFileSync(file, "utf8")).toBe(brief);
}, 60000);
