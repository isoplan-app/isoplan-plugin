import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createRunGit, prepare, pushHandoff } from "./git.js";
import { git, remoteAndClone } from "./fixture.js";
import { checkoutHere, handoffDir } from "./take.js";
import { editedFiles, workedIn, workFolder } from "./worked-in.js";

// Real git, a few dozen spawns each, which is slow on Windows under load.
vi.setConfig({ testTimeout: 30000 });

const run = createRunGit();
const MS = 30000;
const SESSION = "0b5c4d3e-0000-4000-8000-000000000003";

const toolLine = (name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "assistant", ...extra, message: { role: "assistant", content: [{ type: "tool_use", id: `toolu_${name}`, name, input }] } });

test("the files the lead edited, newest first, by Edit, Write or NotebookEdit; reads, subagents' lines and relative paths don't count", () => {
  const a = path.resolve("/work/a.ts");
  const b = path.resolve("/work/b.ipynb");
  const lines = [toolLine("Edit", { file_path: a }), toolLine("NotebookEdit", { notebook_path: b }), toolLine("Read", { file_path: path.resolve("/work/c.ts") }), toolLine("Write", { file_path: path.resolve("/side/d.ts") }, { isSidechain: true }), toolLine("Write", { file_path: "rel.ts" }), '{"type":"assistant","mess'];
  expect(editedFiles(lines.join("\n"))).toEqual([b, a]);
  expect(editedFiles("")).toEqual([]);
});

test("a hand-over goes from the sibling worktree the lead last edited in, on that worktree's branch, and the receiver's take checks that work out (isoplan-app#466)", async () => {
  const root = tempRoot();
  const { clone: main } = remoteAndClone(root, "app");
  const wt = path.join(root, "app-a");
  git(main, "worktree", "add", "-q", "-b", "mac-test/handover", wt);
  fs.writeFileSync(path.join(wt, "feature.js"), "export const done = true;\n");
  git(wt, "add", "feature.js");
  git(wt, "commit", "-q", "-m", "the work");

  // The session started in the main checkout, on main, and wrote in the worktree by path; then,
  // between prepare and hand-over, it wrote the brief, outside every repo.
  const projects = path.join(root, "claude", "projects");
  const brief = path.join(root, "claude", "isoplan", "handoffs", "out", "h466", "brief.md");
  fs.mkdirSync(path.dirname(brief), { recursive: true });
  fs.mkdirSync(path.join(projects, "app"), { recursive: true });
  const edits = [toolLine("Edit", { file_path: path.join(main, "app.js") }), toolLine("Write", { file_path: path.join(wt, "feature.js") }), toolLine("Write", { file_path: brief })];
  fs.writeFileSync(path.join(projects, "app", `${SESSION}.jsonl`), edits.join("\n") + "\n");
  const work = await workFolder(run, main, projects, SESSION, MS);
  expect(path.resolve(work)).toBe(fs.realpathSync(wt));

  const prepared = await prepare(run, work, MS);
  expect(prepared.from).toBe("mac-test/handover");
  const pushed = await pushHandoff(run, work, "h466", MS, { prepared });
  if ("held" in pushed) throw new Error("held");

  const { clone: receiver } = remoteAndClone(root, "receiver");
  const { failures } = await checkoutHere(run, receiver, { id: "h466", brief: "Goal: the feature.", repos: pushed.repos }, handoffDir(path.join(root, "claude"), "h466"), MS);
  expect(failures).toEqual([]);
  expect(git(receiver, "branch", "--show-current")).toBe("isoplan/handoff/h466");
  expect(fs.readFileSync(path.join(receiver, "feature.js"), "utf8")).toBe("export const done = true;\n");
});

test("the session's folder stays, as before, when its newest edit in its repo is in its own checkout, when it edited only outside its repo, or nothing, and when it is in no repo", async () => {
  const root = tempRoot();
  const { clone: main } = remoteAndClone(root, "app");
  const { clone: other } = remoteAndClone(root, "other");
  const plain = path.join(root, "plain");
  fs.mkdirSync(plain);
  const wt = path.join(root, "app-a");
  git(main, "worktree", "add", "-q", "-b", "feat/a", wt);
  // The newest edit in the repo decides: here the main checkout's own, after one in the worktree.
  expect(await workedIn(run, main, [path.join(main, "src", "gone", "x.ts"), path.join(wt, "app.js")], MS)).toBe(main);
  expect(await workedIn(run, main, [path.join(other, "app.js"), path.join(plain, "notes.md")], MS)).toBe(main);
  expect(await workedIn(run, main, [], MS)).toBe(main);
  // A folder in no repo keeps itself, wherever it edited.
  expect(await workedIn(run, plain, [path.join(wt, "app.js")], MS)).toBe(plain);
  expect(await workFolder(run, main, path.join(root, "no-projects"), SESSION, MS)).toBe(main);
});
