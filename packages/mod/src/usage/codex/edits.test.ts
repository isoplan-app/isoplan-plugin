import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { A_DAY, codexFolder, DAY, event, head, item, NEXT_DAY, oneReply, subagentHead, uuid, type CodexFolder, type Line } from "./fixture.js";

const ID = uuid(0, 1);
const TIDES = "github.com/ana/tides";

let codex: CodexFolder;
let repo: string;
beforeEach(() => {
  codex = codexFolder();
  repo = makeRepo("tides", "git@github.com:Ana/Tides.git");
});
afterEach(() => codex.remove());

function makeRepo(name: string, remote: string): string {
  const folder = path.join(codex.root, name);
  fs.mkdirSync(path.join(folder, ".git"), { recursive: true });
  fs.writeFileSync(path.join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(folder, ".git", "config"), `[remote "origin"]\n\turl = ${remote}\n`);
  return folder;
}

const change = (minutes: number, files: string[], status = "completed"): Line =>
  event(minutes, "item_completed", { item: { type: "FileChange", id: "c1", status, changes: Object.fromEntries(files.map((f) => [f, { type: "update" }])) } });
const command = (minutes: number, argv: string[], cwd: string, status = "completed"): Line =>
  event(minutes, "item_completed", { item: { type: "CommandExecution", id: "c2", command: argv, cwd: pathToFileURL(cwd).href, status } });
const called = (minutes: number, call: Record<string, unknown>, output: string): Line[] => [item(minutes, "function_call", { call_id: `c${minutes}`, ...call }), item(minutes, "function_call_output", { call_id: `c${minutes}`, output })];

const session = (lines: Line[], payload: Record<string, unknown> = {}, id = ID) => codex.write(id, [...oneReply(id, 0, [1, 0, 1], { cwd: repo, ...payload }), ...lines]);
const reposOn = async (day = DAY) => (await codex.count()).days[day]?.repos ?? {};

describe("what counts as an edit", () => {
  test("a patch, a move's new place and a shell command's writes", async () => {
    const [a, b] = [makeRepo("a", "https://github.com/ana/a"), makeRepo("b", "https://github.com/ana/b")];
    const moved = event(1, "item_completed", { item: { type: "FileChange", status: "completed", changes: { [path.join(repo, "x.ts")]: { type: "update", move_path: path.join(a, "x.ts") } } } });
    session([moved, command(1, ["bash", "-lc", "echo hi > made.txt"], b)]);
    expect(await reposOn()).toEqual({ [TIDES]: 1, "github.com/ana/a": 1, "github.com/ana/b": 1 });
  });

  test("not a patch that failed, a command the person declined, or one that only reads", async () => {
    session([change(1, [path.join(repo, "x.ts")], "failed"), command(1, ["bash", "-lc", "echo hi > made.txt"], repo, "declined"), command(1, ["bash", "-lc", "cat made.txt"], repo)]);
    expect(await reposOn()).toEqual({});
  });

  test("in older files, the calls the model made, when their output says they ran", async () => {
    const [a, b] = [makeRepo("a", "https://github.com/ana/a"), makeRepo("b", "https://github.com/ana/b")];
    const patch = (file: string) => ({ name: "apply_patch", input: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch\n` });
    session([
      ...called(1, patch("src/x.ts"), "Exit code: 0\nOutput:\nSuccess. Updated the following files:\nM src/x.ts\n"),
      ...called(2, patch(path.join(a, "x.ts")), "unsupported custom tool call: apply_patch"),
      ...called(3, { name: "shell_command", arguments: JSON.stringify({ command: "rm old.txt", workdir: b }) }, "Exit code: 0"),
    ]);
    expect(await reposOn()).toEqual({ [TIDES]: 1, "github.com/ana/b": 1 });
  });

  test("the event older versions wrote for a patch, when it went in", async () => {
    const a = makeRepo("a", "https://github.com/ana/a");
    const end = (success: boolean, file: string) => event(1, "patch_apply_end", { call_id: "c1", success, changes: { [file]: { update: { unified_diff: "", move_path: null } } } });
    session([end(true, path.join(repo, "x.ts")), end(false, path.join(a, "x.ts"))]);
    expect(await reposOn()).toEqual({ [TIDES]: 1 });
  });
});

describe("which repo, and when", () => {
  test("a session counts once per repo, on the first day it or a subagent changed a file there", async () => {
    const kid = uuid(1, 1);
    session([change(A_DAY, [path.join(repo, "x.ts"), path.join(repo, "y.ts")]), change(A_DAY + 1, [path.join(repo, "x.ts")])]);
    codex.write(kid, [subagentHead(kid, 1, ID, ID, { cwd: repo }), ...oneReply(kid, 1).slice(1), change(2, [path.join(repo, "z.ts")])]);
    session([change(3, [path.join(repo, "x.ts")])], {}, uuid(0, 9));
    expect(await reposOn(DAY)).toEqual({ [TIDES]: 2 });
    expect(await reposOn(NEXT_DAY)).toEqual({});
  });

  test("a script's run and Codex's own helpers count for no repo", async () => {
    session([change(1, [path.join(repo, "x.ts")])], { source: "exec", originator: "codex_exec" });
    session([change(1, [path.join(repo, "x.ts")])], { source: { subagent: "review" } }, uuid(0, 9));
    const { repos, unplaced } = (await codex.count()).days[DAY]!;
    expect({ repos, unplaced }).toEqual({ repos: {}, unplaced: 0 });
  });

  test("a deleted folder is placed by the remote the session recorded", async () => {
    const gone = path.join(codex.root, "gone");
    session([change(1, [path.join(gone, "src", "x.ts")])], { cwd: gone, git: { repository_url: "https://github.com/ana/tides.git" } });
    expect((await codex.count()).days[DAY]).toMatchObject({ repos: { [TIDES]: 1 }, unplaced: 0 });
  });

  test("a deleted folder nothing places is counted as that, and never named", async () => {
    session([change(1, [path.join(codex.root, "gone", "x.ts")])]);
    const { repos, unplaced } = (await codex.count()).days[DAY]!;
    expect({ repos, unplaced }).toEqual({ repos: {}, unplaced: 1 });
  });

  test("a repo noted while its folder was there is still known when the file is read again after", async () => {
    const lines = [change(1, [path.join(repo, "x.ts")])];
    session(lines);
    const first = await codex.count();
    fs.rmSync(repo, { recursive: true });
    session([...lines, change(2, [path.join(repo, "src", "y.ts")])]);
    expect((await codex.count(first)).days[DAY]).toMatchObject({ repos: { [TIDES]: 1 }, unplaced: 0 });
  });
});

describe("skills", () => {
  const picked = (minutes: number, name: string, kinds?: string[]): Line =>
    item(minutes, "message", { role: "user", content: [{ type: "input_text", text: `<skill>\n<name>${name}</name>\n<path>/s</path>\nbody\n</skill>` }], ...(kinds && { internal_chat_message_metadata_passthrough: { content_item_kinds: kinds } }) });

  test("each time the person picked one counts, on its day", async () => {
    session([picked(1, "grilling", ["skills.selected_skill_instructions"]), picked(2, "grilling"), picked(A_DAY, "constructor")]);
    const { days } = await codex.count();
    expect(days[DAY]!.skills).toEqual({ grilling: 2 });
    expect(days[NEXT_DAY]!.skills).toEqual({ constructor: 1 });
  });

  test("not the list of skills every session has, nor the same words typed by hand, nor a subagent's", async () => {
    const kid = uuid(1, 1);
    session([picked(1, "typed", ["user.text"]), item(1, "message", { role: "developer", content: [{ type: "input_text", text: "<skill><name>listed</name>" }] })]);
    codex.write(kid, [subagentHead(kid, 1, ID, ID), ...oneReply(kid, 1).slice(1), picked(1, "given")]);
    expect((await codex.count()).days[DAY]!.skills).toEqual({});
  });
});

test("a session's own first line is all that says whose it is", async () => {
  codex.write(ID, [...oneReply(ID, 0), head(ID, A_DAY, { source: "exec" })]);
  expect((await codex.count()).days[DAY]).toMatchObject({ started: 1 });
});
