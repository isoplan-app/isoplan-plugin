import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { gitRepo } from "../data-layer/fixture.js";
import { counter, did, reply, sum } from "./claude/fixture.js";
import { codexFolder, DAY, event, oneReply, uuid } from "./codex/fixture.js";
import { isOnThisComputer } from "./local-io.js";

afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

/** Every path the file system was asked about, from now on; `fails` has asking about a path fail as an unreachable one does. */
function asked(fails: (p: string) => boolean = () => false): string[] {
  const paths: string[] = [];
  const see = (p: unknown) => {
    paths.push(String(p).replace(/\\/g, "/"));
    if (fails(paths.at(-1)!)) throw Object.assign(new Error("unknown error"), { code: "UNKNOWN" });
  };
  const watch = (of: Record<string, any>, names: string[]) => {
    for (const name of names) {
      const real = of[name];
      vi.spyOn(of, name).mockImplementation((...args: unknown[]) => (see(args[0]), real.apply(of, args)));
    }
  };
  watch(fs, ["statSync", "existsSync", "readFileSync", "realpathSync", "lstatSync"]);
  watch(fsp, ["stat", "lstat", "realpath", "readFile", "open", "readdir", "access"]);
  syncBuiltinESMExports();
  return paths;
}
const elsewhere = (paths: string[]) => paths.filter((p) => p.startsWith("//"));

const HOST = "//127.0.0.1/isoplan-none";

test("a path is on another computer when it starts as a network path, however it is written, but for WSL's folders and a drive's long form", () => {
  for (const p of ["\\\\host\\share\\x", "//host/share", "//host", "\\/host\\share", "\\\\?\\UNC\\host\\share", "//?/C:/../../host/share", "//wsl.localhost/../host/share", "//wsl.localhost.evil.example/x", "//./pipe/x", "\\\\wsl$x\\y"]) expect(isOnThisComputer(p), p).toBe(false);
  for (const p of ["C:\\x", "C://host/x", "/home/ana", "x/y", "\\\\wsl.localhost\\Ubuntu\\home", "//WSL$/Ubuntu", "\\\\?\\C:\\x"]) expect(isOnThisComputer(p), p).toBe(true);
});

test("counting never asks about a network path a session names, in an edit, a command or a worktree's pointer", async () => {
  const c = counter();
  // A checkout whose .git points at another computer.
  const pointing = path.join(c.home, "pointing");
  fs.mkdirSync(pointing);
  fs.writeFileSync(path.join(pointing, ".git"), `gitdir: ${HOST}/repo/.git\n`);
  const files = [`${HOST}/a/x.ts`, `${HOST.replace(/\//g, "\\")}\\b\\y.ts`, path.join(pointing, "z.ts")];
  c.lead("s1", [
    ...did("r1", "2026-12-19T10:00:00Z", {
      cwd: c.home,
      calls: [...files.map((file_path, i) => ({ id: `e${i}`, name: "Edit", input: { file_path } })), { id: "b1", name: "Bash", input: { command: `cp notes.txt ${HOST}/drop && cp -r a b ${HOST}/other/` } }],
    }),
  ]);
  const codex = codexFolder();
  const id = uuid(0, 1);
  const changes = Object.fromEntries(files.map((f) => [f, { type: "update" }]));
  codex.write(id, [
    ...oneReply(id, 0, [1, 0, 1], { cwd: codex.root }),
    event(1, "item_completed", { item: { type: "FileChange", status: "completed", changes } }),
    event(1, "item_completed", { item: { type: "CommandExecution", status: "completed", cwd: codex.root, command: ["bash", "-lc", `cp notes.txt ${HOST}/drop`] } }),
  ]);
  const paths = asked();
  const claude = await c.count("2026-12-20T12:00:00Z");
  const theirs = await codex.count();
  expect(paths.length).toBeGreaterThan(5);
  expect(elsewhere(paths)).toEqual([]);
  // Files on another computer are in no repo, which isn't a folder that is gone. The checkout here is in one, known by where its .git points.
  for (const day of [claude.days["2026-12-19"]!, theirs.days[DAY]!]) expect([day.started, Object.keys(day.repos), day.unplaced]).toEqual([1, [expect.stringMatching(/^local:.*\/isoplan-none\/repo$/)], 0]);
  codex.remove();
});

test("a folder that can't be looked at isn't one, and the rest of the session is still counted", async () => {
  const c = counter();
  const repo = gitRepo(path.join(c.home, "repo"));
  const cp = (n: number) => did(`r${n}`, `2026-12-19T10:00:0${n}Z`, { cwd: repo, calls: [{ id: `b${n}`, name: "Bash", input: { command: `cp notes.txt ${c.home.replace(/\\/g, "/")}/unreachable${n}/drop` } }] });
  c.lead("s1", [...cp(1), ...cp(2), reply("r3", "2026-12-19T10:00:03Z")]);
  asked((p) => p.includes("/unreachable"));
  expect(sum(await c.count("2026-12-20T12:00:00Z")).written).toBe(3);
  expect(c.logged).toEqual([]);
});
