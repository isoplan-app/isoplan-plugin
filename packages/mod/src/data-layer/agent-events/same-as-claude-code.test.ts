// The same work in Codex and in Claude Code reads as the same facts: the floor shows both alike, and
// a file changed in both is one file, by its key, so the office can tell a conflict between the two.

import { expect, test } from "vitest";
import { createClaudeCode } from "../claude-code.js";
import { defaults } from "../fixture.js";
import { fileKey } from "../file-key.js";
import type { AgentEvent } from "./event.js";
import { by, madeUpRepo, ROOT_COMMIT, storeIn, takeAll } from "./sessions-fixture.js";

const START = Date.parse("2026-12-24T12:00:00Z");
const NOW = START + 60_000;

type Call = { claude: { name: string; input: Record<string, unknown> }; codex: { name: string; input: unknown } };
const patch = (body: string) => ({ name: "apply_patch", input: { command: `*** Begin Patch\n${body}\n*** End Patch\n` } });

/** What Claude Code's source reads of a session that made `calls`, a second apart, off a transcript in memory. */
async function claudeCode(root: string, home: string, calls: Call[]) {
  const repo = madeUpRepo(root);
  const time = (n: number) => new Date(START + n * 1000).toISOString();
  const lines = [
    { type: "user", cwd: root, timestamp: time(0), message: { role: "user", content: "go" } },
    ...calls.map((c, i) => ({ type: "assistant", cwd: root, timestamp: time(i + 1), message: { role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${i}`, ...c.claude }] } })),
  ];
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const file = `${home}/.claude/projects/${root.replace(/[^a-zA-Z0-9]/g, "-")}/s1.jsonl`;
  const source = createClaudeCode({
    ...repo.io,
    claudeDir: `${home}/.claude`,
    home,
    stat: async (p) => (p === file ? { isDir: false, mtimeMs: START + calls.length * 1000, size: text.length } : repo.io.stat(p)),
    read: async () => text,
  });
  const { facts } = await source.read({ sessionId: "s1", cwd: root, now: NOW, config: defaults, resolve: repo.resolve, projectOf: repo.projectOf, rootCommit: repo.rootCommit });
  return facts!;
}

async function codex(root: string, calls: Call[]) {
  const store = await storeIn(madeUpRepo(root));
  const s = by("s1", root, { start: START - 2000 });
  const events: AgentEvent[] = [s.start(), s.prompt("go"), ...calls.map((c) => s.tool(c.codex.name, c.codex.input))];
  await takeAll(store, events);
  return (await store.facts("s1", NOW))!;
}

// Everything the office is told, but who did it.
const plain = (list: { agent: string }[]) => list.map(({ agent: _, ...fact }) => fact);

const WINDOWS: Call[] = [
  { claude: { name: "Edit", input: { file_path: "C:\\work\\shop\\src\\cart.ts" } }, codex: patch("*** Update File: src/cart.ts\n@@\n-a\n+b") },
  { claude: { name: "Write", input: { file_path: "C:\\work\\shop\\Src\\new file.ts" } }, codex: patch("*** Add File: C:\\work\\shop\\Src\\new file.ts\n+x") },
  { claude: { name: "PowerShell", input: { command: "Set-Location src; Set-Content -Path price.ts -Value 'x'" } }, codex: { name: "Bash", input: { command: "Set-Location src; Set-Content -Path price.ts -Value 'x'" } } },
  { claude: { name: "PowerShell", input: { command: "Get-Content -Raw 'src/my notes.md'" } }, codex: { name: "Bash", input: { command: "Get-Content -Raw 'src/my notes.md'" } } },
  { claude: { name: "PowerShell", input: { command: "Remove-Item src\\old.ts" } }, codex: patch("*** Delete File: src\\old.ts") },
];
const MACOS: Call[] = [
  { claude: { name: "Edit", input: { file_path: "/Users/sam/work/shop/src/cart.ts" } }, codex: patch("*** Update File: src/cart.ts\n@@\n-a\n+b") },
  { claude: { name: "Write", input: { file_path: "/Users/sam/work/shop/src/new file.ts" } }, codex: patch("*** Add File: src/new file.ts\n+x") },
  { claude: { name: "Bash", input: { command: "cd src && sed -i 's/a/b/' price.ts" } }, codex: { name: "Bash", input: { command: "cd src && sed -i 's/a/b/' price.ts" } } },
  { claude: { name: "Bash", input: { command: "cat > src/made.ts <<'EOF'\nrm src/cart.ts\nEOF" } }, codex: { name: "Bash", input: { command: "cat > src/made.ts <<'EOF'\nrm src/cart.ts\nEOF" } } },
  { claude: { name: "Bash", input: { command: "head -5 src/cart.ts" } }, codex: { name: "Bash", input: { command: "head -5 src/cart.ts" } } },
];

test.each([
  ["Windows", "C:/work/shop", "C:/Users/sam", WINDOWS],
  ["macOS", "/Users/sam/work/shop", "/Users/sam", MACOS],
])("the same changes on %s are the same files, keys, names, branches and times", async (_, root, home, calls) => {
  const theirs = await claudeCode(root, home, calls);
  const ours = await codex(root, calls);
  expect(plain(theirs.edits)).toHaveLength(4);
  expect(plain(ours.edits)).toEqual(plain(theirs.edits));
  expect(plain(theirs.reads)).toHaveLength(1);
  expect(plain(ours.reads)).toEqual(plain(theirs.reads));
  // What the agent is doing now, and what the floor shows of the session.
  expect(ours.agents[0]!.doing).toEqual(theirs.agents[0]!.doing);
  const { title, branch, checkout, status, lights } = theirs.session;
  expect(ours.session).toMatchObject({ title, branch, checkout, status, lights });
});

test("each call alone shows the same doing in both", async () => {
  for (const [root, home, calls] of [
    ["C:/work/shop", "C:/Users/sam", WINDOWS],
    ["/Users/sam/work/shop", "/Users/sam", MACOS],
  ] as const) {
    for (const call of calls) expect((await codex(root, [call])).agents[0]!.doing).toEqual((await claudeCode(root, home, [call])).agents[0]!.doing);
  }
});

test("a file in two worktrees, or on two computers, has one key whatever its path's case or slashes", async () => {
  const onWindows = await codex("C:/work/shop", [{ claude: { name: "", input: {} }, codex: patch("*** Update File: Src\\Cart.ts") }]);
  const onMac = await codex("/Users/sam/work/shop", [{ claude: { name: "", input: {} }, codex: patch("*** Update File: src/cart.ts") }]);
  expect([onWindows.edits[0]!.key, onMac.edits[0]!.key]).toEqual([fileKey(ROOT_COMMIT, "src/cart.ts"), fileKey(ROOT_COMMIT, "src/cart.ts")]);
});
