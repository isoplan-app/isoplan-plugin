// The usual ways to change the code are refused in a colleague's session of a multiplayer session, by the
// record on this computer: whether or not Isoplan's app runs, also once it ended, in a session that Codex
// opened again, for subagents, and in a copy. No other session is ever refused, whatever state the record is in.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { defaults, tempRoot } from "../../data-layer/fixture.js";
import type { ForkedFrom } from "../../data-layer/agent-events/event.js";
import { colleagueSessionsPath } from "../../multiplayer/colleague-sessions.js";
import { createThreads } from "../thread/thread.js";
import { readsOnly } from "./reads-only.js";

const [NOORS, OWN, FORK] = ["019e5c00-0000-7000-8000-000000000001", "019e5c00-0000-7000-8000-000000000002", "019e5c00-0000-7000-8000-000000000003"];

function computer({ origin = async (): Promise<ForkedFrom | null> => null, platform = "win32" as NodeJS.Platform, config = async () => defaults } = {}) {
  const claudeDir = tempRoot();
  const file = colleagueSessionsPath(claudeDir);
  const record = (text: string) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
  const threads = createThreads();
  const asked: [string, string | null, boolean][] = [];
  const logged: string[] = [];
  const machine = { platform, home: "C:/Users/noor", temporary: ["C:\\Users\\noor\\AppData\\Local\\Temp"] };
  const refused = readsOnly({ claudeDir, config, originOf: async (session, { transcript, saysFork }) => (asked.push([session, transcript, saysFork]), await origin()), transcriptOf: async (session) => `C:/found/${session}.jsonl`, machine, log: (text) => logged.push(text) });
  const call = (session: string, tool: string, command: unknown, thread = session) =>
    refused(threads.of(session), { source: "codex", session, thread, at: 1, event: "PreToolUse", data: { transcript_path: `C:/codex/${thread}.jsonl`, cwd: "C:/w/shop", tool_name: tool, tool_input: { command } } as never });
  return { file, record, threads, asked, logged, call, hasNoors: () => record(JSON.stringify({ sessions: [{ session: NOORS, server: "https://acme.example", owner: "Adam", at: "2026-12-29T10:00:00Z" }] })) };
}

const PATCH = "*** Begin Patch\n*** Update File: cart.ts\n*** End Patch";

test("a patch, and a command that changes a file, are refused in a colleague's session, a subagent's too, and what reads the code or runs it goes through", async () => {
  const { call, hasNoors } = computer();
  hasNoors();
  expect(await call(NOORS, "apply_patch", PATCH)).toBe(
    "Isoplan: not run, since this session is there to read Adam's work, not to change it: the apply_patch tool changes files. The agent here can try something out in the system's temporary folder, with a shell command. For changes of their own, the person here opens a new Codex session.",
  );
  expect(await call(NOORS, "apply_patch", PATCH, "sub")).toContain("not run");
  // Codex says `Bash` for PowerShell too, whose own commands these are.
  for (const command of ["Remove-Item cart.ts", "New-Item cart.ts -Force", "Set-Content cart.ts x", "(Get-Content cart.ts) -replace 'a','b' | Set-Content cart.ts", "git commit -am x"]) expect(await call(NOORS, "Bash", command), command).toContain("not run");
  // Bash's, by its here-document, and typed in PowerShell all the same.
  for (const command of ["sed -i s/a/b/ cart.ts", "cat > cart.ts <<'EOF'\nx\nEOF"]) expect(await call(NOORS, "Bash", command), command).toContain("not run");
  for (const command of ["Get-Content cart.ts", "npm test", "git diff main", "Set-Content $env:TEMP/try.ts x"]) expect(await call(NOORS, "Bash", command), command).toBeNull();
  expect(await call(NOORS, "mcp__github__get_issue", undefined)).toBeNull();
});

test("on a Mac the same tool's command is Bash's", async () => {
  const { call, hasNoors } = computer({ platform: "darwin" });
  hasNoors();
  expect(await call(NOORS, "Bash", "rm cart.ts")).toContain("`rm cart.ts` changes");
  expect(await call(NOORS, "Bash", "cat cart.ts")).toBeNull();
});

test("nothing is left open to type into with write_stdin, which no hook hears of", async () => {
  const { call, hasNoors } = computer();
  hasNoors();
  expect(await call(NOORS, "Bash", "cmd /q /k")).toContain("not to change it: `cmd /q /k` opens something to type into, and what is typed there isn't checked; run the command itself");
  expect(await call(OWN, "Bash", "cmd /q /k")).toBeNull();
});

test("while it is live the agent is told to say what it would change, which the owner then hears", async () => {
  const { call, hasNoors, threads } = computer();
  hasNoors();
  threads.of(NOORS).shown.multiplayer.set("https://acme.example", [{ id: "m1", role: "colleague", other: "Adam", state: "live", listening: true }]);
  expect(await call(NOORS, "apply_patch", PATCH)).toBe("Isoplan: not run, since this session is there to read Adam's work, not to change it: the apply_patch tool changes files. The agent here can say what it would change instead, and try something out in the system's temporary folder, with a shell command.");
});

test("an ordinary session is never refused, with a record of others, with none and with a damaged one", async () => {
  const { call, record, hasNoors, asked, file } = computer();
  expect(await call(OWN, "apply_patch", PATCH)).toBeNull();
  hasNoors();
  expect(await call(OWN, "apply_patch", PATCH)).toBeNull();
  record("{ not json");
  expect(await call(OWN, "apply_patch", PATCH)).toBeNull();
  // It is looked at and left as it is: the file is the app's.
  expect(fs.readFileSync(file, "utf8")).toBe("{ not json");
  expect(asked.length).toBeLessThanOrEqual(1);
});

test("where the record can't say any more, a session it was known to hold stays refused, and one that Isoplan's app said it of", async () => {
  const { call, record, hasNoors, threads } = computer();
  hasNoors();
  expect(await call(NOORS, "apply_patch", PATCH)).toContain("Adam");
  record("{ not json");
  expect(await call(NOORS, "apply_patch", PATCH)).toContain("Adam");
  const other = computer();
  other.record("{ not json");
  expect(await other.call(NOORS, "apply_patch", PATCH)).toBeNull();
  other.threads.of(NOORS).shown.colleagueOf = "Adam";
  expect(await other.call(NOORS, "apply_patch", PATCH)).toContain("Adam");
  // The office's word of it comes first of all, to a session that joined with the app away.
  other.threads.of(OWN).shown.multiplayer.set("wss://acme.example", [{ id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true }]);
  expect(await other.call(OWN, "apply_patch", PATCH)).toContain("Adam");
  // Read again at the next call, with nothing kept of a failure.
  other.hasNoors();
  other.threads.of(NOORS).shown.colleagueOf = null;
  expect(await other.call(NOORS, "apply_patch", PATCH)).toContain("Adam");
  expect(threads.of(OWN).shown.colleagueOf).toBeNull();
});

test("where the check of a command fails, it is refused in a colleague's session and goes through in any other", async () => {
  const { call, hasNoors, logged } = computer({ config: async () => Promise.reject(new Error("no config")) });
  hasNoors();
  expect(await call(NOORS, "Bash", "npm test")).toContain("not to change it: Isoplan's check of what it would change failed");
  expect(await call(OWN, "Bash", "npm test")).toBeNull();
  expect(logged.join("\n")).toContain("no config");
});

test("a copy of a colleague's session is refused before the app has written it down, and a copy of an ordinary one isn't", async () => {
  const copy = computer({ origin: async () => ({ sessions: [NOORS], isAll: true }) });
  copy.hasNoors();
  expect(await copy.call(FORK, "apply_patch", PATCH)).toContain("Adam");
  expect(await copy.call(FORK, "Bash", "Remove-Item cart.ts")).toContain("Adam");
  expect(copy.asked).toEqual([[FORK, `C:/codex/${FORK}.jsonl`, false]]);
  // A subagent's hooks name the subagent's own file.
  const subagent = computer({ origin: async () => ({ sessions: [NOORS], isAll: true }) });
  subagent.hasNoors();
  expect(await subagent.call(FORK, "apply_patch", PATCH, "sub")).toContain("Adam");
  expect(subagent.asked).toEqual([[FORK, `C:/found/${FORK}.jsonl`, false]]);
  const own = computer({ origin: async () => ({ sessions: [OWN], isAll: true }) });
  own.hasNoors();
  expect(await own.call(FORK, "apply_patch", PATCH)).toBeNull();
  // Not all of it could be read: it goes through, and is asked about again at the next call.
  let all = false;
  const later = computer({ origin: async () => ({ sessions: all ? [NOORS, OWN] : [OWN], isAll: all }) });
  later.hasNoors();
  expect(await later.call(FORK, "apply_patch", PATCH)).toBeNull();
  all = true;
  expect(await later.call(FORK, "apply_patch", PATCH)).toContain("Adam");
});

test("on a computer with no colleague's session nothing is asked about where a session came from", async () => {
  const { call, asked } = computer();
  await call(FORK, "apply_patch", PATCH);
  expect(asked).toEqual([]);
});
