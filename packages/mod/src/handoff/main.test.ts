// The handoff commands' script, run as it ships (dist/handoff.js), with a throwaway Claude config
// folder: what hand-over makes of a spin-off's task before it reaches any office, and what a take in
// the wrong folder sends it.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { MAX_HANDOFF_TITLE_LENGTH, MAX_TASK_LENGTH } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { approvedPath } from "../data-layer/approved-file.js";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { remoteAndClone } from "./fixture.js";

function handOver(claudeDir: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [path.join(modDir, "dist", "handoff.js"), "hand-over", ...args], { cwd: tempRoot(), env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, CLAUDE_PROJECT_DIR: "" }, encoding: "utf8", windowsHide: true });
  return { code: r.status, out: r.stdout.trim() };
}

/** A prepare's folder for `id`, with its brief written. */
function prepared(id: string) {
  const claudeDir = path.join(tempRoot(), "claude");
  const folder = path.join(claudeDir, "isoplan", "handoffs", "out", id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "brief.md"), "Title: Docs pages\nSummary: Write the docs pages.\n\nGoal: the docs.\n");
  return { claudeDir, folder, brief: path.join(folder, "brief.md") };
}

test("hand-over --task with nothing after it stops, rather than handing over without the task", () => {
  const p = prepared("h-trailing");
  expect(handOver(p.claudeDir, "--id", "h-trailing", "--to", "me", "--brief", p.brief, "--task")).toEqual({ code: 1, out: "hand-over --task needs the task file." });
});

test("hand-over refuses a brief with no summary for people, so the agent writes one", () => {
  const p = prepared("h-no-summary");
  fs.writeFileSync(p.brief, "Title: Docs pages\nGoal: the docs.\n");
  const r = handOver(p.claudeDir, "--id", "h-no-summary", "--to", "Sam", "--brief", p.brief);
  expect(r).toEqual({ code: 1, out: expect.stringContaining(`The brief at ${p.brief} has no summary for people. Start it with a line "Summary: "`) });
});

test("hand-over refuses a brief with no title, or one longer than MAX_HANDOFF_TITLE_LENGTH, and says how to fix it", () => {
  const p = prepared("h-no-title");
  fs.writeFileSync(p.brief, "Summary: Write the docs pages.\n\nGoal: the docs.\n");
  expect(handOver(p.claudeDir, "--id", "h-no-title", "--to", "Sam", "--brief", p.brief)).toEqual({ code: 1, out: expect.stringContaining(`The brief at ${p.brief} has no title. Start it with a line "Title: " and one to four plain words`) });
  const long = "x".repeat(MAX_HANDOFF_TITLE_LENGTH + 1);
  fs.writeFileSync(p.brief, `Title: ${long}\nSummary: Write the docs pages.\n\nGoal: the docs.\n`);
  expect(handOver(p.claudeDir, "--id", "h-no-title", "--to", "Sam", "--brief", p.brief)).toEqual({ code: 1, out: expect.stringContaining(`The title at the top of ${p.brief} is ${MAX_HANDOFF_TITLE_LENGTH + 1} characters long; it can be at most ${MAX_HANDOFF_TITLE_LENGTH}`) });
});

test("a task written at prepare --spin-off goes with the hand-over even when --task is left out", () => {
  const p = prepared("h-left-out");
  const task = path.join(p.folder, "task.md");
  // Too long, so hand-over stops on it before reaching any office: it read the task.
  fs.writeFileSync(task, "x".repeat(MAX_TASK_LENGTH + 1));
  const r = handOver(p.claudeDir, "--id", "h-left-out", "--to", "me", "--brief", p.brief);
  expect(r.code).toBe(1);
  expect(r.out).toContain(`The task at ${task} is ${MAX_TASK_LENGTH + 1} characters long`);
});

test("a take in a folder that isn't a clone of the handover's repo tells the office nothing, so the handover still waits (isoplan-app#466)", async () => {
  const remote = "https://example.com/team/app.git";
  const elsewhere = remoteAndClone(tempRoot(), "other").clone;
  // The office: it knows the code, and says which repo the handover checks out. Anything else asked of it is noted.
  const asked: string[] = [];
  const office = http.createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ project: "github.com/team/app", repos: [{ path: ".", remote }] }));
  });
  office.on("upgrade", (request, socket) => {
    asked.push(`upgrade ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => office.listen(0, "127.0.0.1", resolve));
  try {
    const server = `ws://127.0.0.1:${(office.address() as AddressInfo).port}/data-layer`;
    const claudeDir = path.join(tempRoot(), "claude");
    fs.mkdirSync(path.join(claudeDir, "isoplan"), { recursive: true });
    fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ server }));
    fs.mkdirSync(path.dirname(approvedPath(claudeDir, server)), { recursive: true });
    fs.writeFileSync(approvedPath(claudeDir, server), JSON.stringify({ server, version: "v1", repos: ["github.com/team/app"], fetched: Date.now(), checked: Date.now() }));
    const child = spawn(process.execPath, [path.join(modDir, "dist", "handoff.js"), "take", "ABCD-EFGH"], {
      cwd: elsewhere,
      env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, CLAUDE_PROJECT_DIR: elsewhere, CLAUDE_CODE_SESSION_ID: "0b5c4d3e-0000-4000-8000-000000000002" },
      windowsHide: true,
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect({ code, out: out.trim() }).toEqual({ code: 1, out: expect.stringMatching(/^This handover is in app, and this session's folder isn't a clone of it, so nothing was taken: the handover still waits for you\. Open Claude Code in your clone of app and run \/isoplan:take ABCD-EFGH there\./) });
    // Only the code was looked up: no link was opened, so no take or taken reached the office.
    expect(asked).toEqual(["POST /data-layer/handoff-room"]);
  } finally {
    office.close();
  }
}, 60000);
