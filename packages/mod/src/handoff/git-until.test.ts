import { expect, test } from "vitest";
import type { GitResult, RunGit } from "./git.js";
import { gitUntil } from "./git-until.js";

const DONE: GitResult = { code: 0, stdout: "", stderr: "", timedOut: false };

/** Git that notes each command with the time it was given, and does `during` while one runs. */
function noted(during = () => {}) {
  const ran: { command: string; timeoutMs: number }[] = [];
  const run: RunGit = async (args, { timeoutMs }) => {
    ran.push({ command: args.join(" "), timeoutMs });
    during();
    return DONE;
  };
  return { ran, run };
}

test("only what asks a remote is held to the time left: a command that changes the work tree is always let finish", async () => {
  const { ran, run } = noted();
  const late = gitUntil(run, Date.now() - 1);
  const o = { cwd: ".", timeoutMs: 1000 };
  for (const args of [["fetch", "origin", "x"], ["-c", "core.hooksPath=none", "clone", "r", "d"], ["ls-remote", "origin"]]) expect(await late(args, o)).toMatchObject({ code: null, stderr: "it took too long, so it was stopped" });
  expect(ran).toEqual([]);
  expect(await late(["-c", "core.hooksPath=none", "switch", "fetch"], o)).toEqual(DONE);
  expect(ran).toEqual([{ command: "-c core.hooksPath=none switch fetch", timeoutMs: 1000 }]);
  await gitUntil(run, Date.now() + 500)(["fetch", "origin", "x"], o);
  expect(ran[1]!.timeoutMs).toBeLessThanOrEqual(500);
});

test("once the person gives up, nothing more is fetched, and a fetch that was under way isn't built on", async () => {
  const gone = new AbortController();
  const { ran, run } = noted(() => gone.abort());
  const git = gitUntil(run, Date.now() + 60000, gone.signal);
  const o = { cwd: ".", timeoutMs: 1000 };
  expect((await git(["fetch", "origin", "x"], o)).code).toBeNull();
  expect((await git(["fetch", "origin", "y"], o)).code).toBeNull();
  expect(ran.map((r) => r.command)).toEqual(["fetch origin x"]);
});
