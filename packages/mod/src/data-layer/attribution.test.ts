import type { Facts } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { attributionCache, createAttribution, forOffice, type Welcome } from "./attribution.js";
import { fileKey } from "./file-key.js";
import { createRootCommits } from "./root-commit.js";

const at = "2026-10-20T09:00:00.000Z";
const web = { id: "github.com/team/web", name: "web" };
const secret = { id: "github.com/me/notes", name: "notes" };
const home = "C:/Users/ada";
const welcome = (projects: string[], fileKeys = true): Welcome => ({ projects: new Set(projects), fileKeys });
const keyOf = (file: string) => fileKey("a".repeat(40), file);
const facts: Facts = {
  session: { id: "s", source: "claude-code", lead: "s:lead", title: "x", titleFrom: "source", branch: null, lastActive: at, status: "active", lights: "on" },
  agents: [
    { id: "s:lead", source: "claude-code", session: "s", startedBy: null, agentType: null, task: null, status: "working", statusSince: at, lastActive: at, doing: { kind: "write", file: "n.md", name: "n.md", since: at, project: secret, away: true }, usage: null },
    { id: "w", source: "claude-code", session: "s", startedBy: "s:lead", agentType: "worker", task: null, status: "working", statusSince: at, lastActive: at, doing: { kind: "run", since: at, project: web, away: true }, usage: null },
  ],
  edits: [
    { agent: "w", file: "README.md", key: keyOf("README.md"), name: "README.md", at },
    { agent: "w", file: "README.md", key: keyOf("README.md"), name: "README.md", at, project: web, away: true },
    { agent: "s:lead", file: "n.md", key: keyOf("n.md"), name: "n.md", at, project: secret, away: true },
  ],
  reads: [{ agent: "w", file: "x.md", key: keyOf("x.md"), name: "x.md", at, project: secret }],
  waits: [],
  reports: [],
};

const keyed = (f: Facts["edits"][number]) => {
  const { file: _file, ...rest } = f;
  return rest;
};

test("forOffice: another repo's files and commands leave only for a project the office holds, and none before a welcome", () => {
  const kept = forOffice(facts, welcome(["github.com/team/web"]), home);
  expect(kept.edits).toEqual([keyed(facts.edits[0]!), keyed(facts.edits[1]!)]);
  expect(kept.reads).toEqual([]);
  expect(kept.agents.map((a) => a.doing)).toEqual([{ kind: "write", since: at }, facts.agents[1]!.doing]);
  const before = forOffice(facts, null, home);
  expect(before.edits).toEqual([]);
  expect(before.agents.map((a) => a.doing)).toEqual([{ kind: "write", since: at }, { kind: "run", since: at }]);
});

test("forOffice: a file leaves only by its key and name, to a server that reads them so, and never by its path (isoplan-app#480)", () => {
  const unkeyed: Facts = { ...facts, edits: [...facts.edits, { agent: "w", file: "shallow.md", name: "shallow.md", at }] };
  const keys = forOffice(unkeyed, welcome(["github.com/me/notes"]), home);
  expect(keys.edits).toEqual(facts.edits.filter((e) => !e.project || e.project === secret).map(keyed));
  expect(keys.agents[0]!.doing).toEqual({ kind: "write", name: "n.md", since: at, project: secret, away: true });
  // A server that doesn't say it reads keys is sent no edits or reads, and no file in `doing`.
  const old = forOffice(unkeyed, welcome(["github.com/me/notes"], false), home);
  expect([old.edits, old.reads]).toEqual([[], []]);
  expect(old.agents[0]!.doing).toEqual({ kind: "write", since: at, project: secret, away: true });
});

test("forOffice: checkouts leave with the home folder as ~ and forward slashes", () => {
  const at_home: Facts = { ...facts, session: { ...facts.session, checkout: "c:\\users\\ada\\orca\\web" }, agents: facts.agents.map((a) => (a.id === "w" ? { ...a, checkout: "C:/Users/ada" } : a)) };
  const sent = forOffice(at_home, welcome([]), home);
  expect(sent.session.checkout).toBe("~/orca/web");
  expect(sent.agents[1]!.checkout).toBe("~");
  expect(forOffice({ ...facts, session: { ...facts.session, checkout: "D:\\work\\web" } }, null, home).session.checkout).toBe("D:/work/web");
  expect(forOffice({ ...facts, session: { ...facts.session, checkout: "/Users/ada/web" } }, null, "/Users/ada").session.checkout).toBe("~/web");
});

test("forOffice: a subagent's checkout in another repo goes only where that repo's files may", () => {
  const withCheckout: Facts = { ...facts, agents: facts.agents.map((a) => (a.id === "w" ? { ...a, checkout: "C:/w/web-wt", branch: "feat/x" } : a)) };
  const checkouts = { w: "github.com/team/web" };
  expect(forOffice(withCheckout, welcome(["github.com/team/web"]), home, checkouts).agents[1]).toMatchObject({ checkout: "C:/w/web-wt", branch: "feat/x" });
  const hidden = forOffice(withCheckout, null, home, checkouts).agents[1]!;
  expect(["checkout" in hidden, "branch" in hidden]).toEqual([false, false]);
  // The session's own worktrees aren't named, and go as before.
  expect(forOffice(withCheckout, null, home, {}).agents[1]).toMatchObject({ checkout: "C:/w/web-wt" });
});

test("forOffice: another repo's areas leave only for a project the office holds, the session's own always", () => {
  const own = { folder: "src", reads: 1, searches: 0, tokens: 10, ms: 5, corrections: 0 };
  const away = { ...own, folder: "docs", project: secret, away: true as const };
  const withAreas: Facts = { ...facts, areas: [own, away] };
  expect(forOffice(withAreas, welcome(["github.com/me/notes"]), home).areas).toEqual([own, away]);
  expect(forOffice(withAreas, welcome(["github.com/team/web"]), home).areas).toEqual([own]);
  expect(forOffice(withAreas, null, home).areas).toEqual([own]);
  expect("areas" in forOffice(facts, null, home)).toBe(false);
});

test("a file's key is the same in every clone of its repo and for any spelling of its path, and differs between repos", () => {
  const root = "0f".repeat(20);
  expect(fileKey(root, "src/App.vue")).toMatch(/^[0-9a-f]{32}$/);
  expect(fileKey(root, "src\\app.vue")).toBe(fileKey(root, "src/App.vue"));
  expect(fileKey("1e".repeat(20), "src/App.vue")).not.toBe(fileKey(root, "src/App.vue"));
});

test("a file is keyed by its repo's root commit, and a repo with none (a shallow clone) gives its files no key", async () => {
  const where = { toplevel: "/r", commonDir: "/r/.git", branch: "main" };
  const place = (rootCommit: () => string | null) =>
    createAttribution({ folder: "/r", where, resolve: async () => where, projectOf: () => web, rootCommit, stat: () => ({ isDir: true, mtimeMs: 0, size: 0 }), realpath: (p) => p, cache: attributionCache(), now: 0 });
  const root = "0f".repeat(20);
  expect(await place(() => root).file("/r/src/App.vue")).toEqual({ file: "src/App.vue", key: fileKey(root, "src/App.vue"), name: "App.vue", branch: "main" });
  expect(await place(() => null).file("/r/src/App.vue")).toEqual({ file: "src/App.vue", name: "App.vue", branch: "main" });

  // The lowest of several roots; none from a shallow clone, which the log says once.
  const said: string[] = [];
  let shallow = false;
  const run = (argv: string[]) => ({ code: 0, stdout: argv.includes("--is-shallow-repository") ? String(shallow) : `${"b".repeat(40)}\n${"a".repeat(40)}\n` });
  expect(await createRootCommits(run, (t) => said.push(t)).of(where, 0, 1000)).toBe("a".repeat(40));
  shallow = true;
  const roots = createRootCommits(run, (t) => said.push(t));
  expect([await roots.of(where, 0, 1000), await roots.of(where, 2000, 1000)]).toEqual([null, null]);
  expect(said).toHaveLength(1);
});
