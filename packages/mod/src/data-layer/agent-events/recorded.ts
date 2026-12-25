// The hook payloads Codex 0.180.0 really sent (recorded/*.jsonl), one event a line, as the runner takes
// them from the pipe, for the tests. They were recorded on Windows, in sessions against a stand-in for
// OpenAI's API. `{repo}` stands for the folder they ran in, and `{codex}` for Codex's own.
//
// one-subagent             the lead edits lead.txt, then its subagent `helper` edits sub.txt and runs a command
// nested-subagents         `kid`, started by the lead, starts `grandkid`, and later gets more work from the lead
// older-subagent-tool      a subagent started with the older tool, whose answer gives the new agent's id
// stopped-by-the-person    a patch and a command are each refused, a command is allowed and the turn ends
// compacted-then-cleared   a compaction the person asked for, a turn stopped with Esc, then /clear
// patch-typed-in-the-shell apply_patch as a shell command, and a second session whose model call failed
// interrupted-subagent     the lead stops its subagent `helper` while that runs a command, and goes on
// resumed-and-forked       sessions resumed under the same id, and forked under a new one

import fs from "node:fs";
import path from "node:path";
import type { AgentEvent } from "./event.js";

export type Recording = "one-subagent" | "nested-subagents" | "older-subagent-tool" | "stopped-by-the-person" | "compacted-then-cleared" | "patch-typed-in-the-shell" | "interrupted-subagent" | "resumed-and-forked";

/** One recording's events, in the order they came, as if it ran in `repo`: a Windows path or a POSIX one. */
export function recorded(name: Recording, repo: string): AgentEvent[] {
  const windows = /^[A-Za-z]:/.test(repo);
  const root = windows ? repo.replaceAll("/", "\\") : repo;
  const codex = windows ? "C:\\Users\\sam\\.codex" : "/Users/sam/.codex";
  const place = (value: unknown): unknown => {
    if (typeof value === "string") {
      const put = (text: string, mark: string, folder: string) => text.replaceAll(new RegExp(`\\{${mark}\\}((?:\\\\[\\w.-]+)*)`, "g"), (_, rest: string) => folder + (windows ? rest : rest.replaceAll("\\", "/")));
      return put(put(value, "repo", root), "codex", codex);
    }
    if (Array.isArray(value)) return value.map(place);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, place(v)]));
    return value;
  };
  const text = fs.readFileSync(path.join(import.meta.dirname, "recorded", `${name}.jsonl`), "utf8");
  return text.split("\n").filter(Boolean).map((l) => place(JSON.parse(l)) as AgentEvent);
}
