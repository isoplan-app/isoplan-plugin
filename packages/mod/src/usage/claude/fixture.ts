// Made-up Claude Code transcripts for the counter's tests, on the data layer's fixtures.

import fs from "node:fs";
import path from "node:path";
import { defaults, line, session, tempRoot } from "../../data-layer/fixture.js";
import { modelNames } from "../model-names.js";
import type { AgentUsage } from "../types.js";
import { claudeCodeReader, type ClaudeReaderOptions } from "./reader.js";

export const names = modelNames([/^(claude-[a-z]+-\d-\d)$/]);
export const MODEL = "claude-opus-5-5";

/** The usage of a reply that wrote `written` tokens, read 10 new ones (4 into the cache) and 100 again. */
export const usage = (written: number) => ({ input_tokens: 6, cache_creation_input_tokens: 4, cache_read_input_tokens: 100, output_tokens: written });

interface ReplyOptions {
  written?: number;
  calls?: { id: string; name: string; input: Record<string, unknown> }[];
  entrypoint?: string;
  cwd?: string;
  model?: string;
}

/** One line of the reply `id`, at `when`, an ISO time. */
export function reply(id: string, when: string, { written = 1, calls = [], entrypoint = "cli", cwd = path.join(path.parse(process.cwd()).root, "nowhere"), model = MODEL }: ReplyOptions = {}) {
  const made = line.reply(cwd, id, usage(written), 0, model);
  return { ...made, timestamp: when, entrypoint, uuid: `${id}-${when}`, message: { ...made.message, content: calls.length ? calls.map((c) => ({ type: "tool_use", ...c })) : made.message.content } };
}

/** The reply `id` and the results of its calls. With `error`, each result is that error. */
export function did(id: string, when: string, options: ReplyOptions, error?: string) {
  const content = (options.calls ?? []).map((c) => ({ type: "tool_result", tool_use_id: c.id, content: error ?? "…", is_error: error !== undefined }));
  return [reply(id, when, options), { type: "user", uuid: `${id}-results`, timestamp: when, message: { role: "user", content } }];
}

export const at = (when: string, l: Record<string, unknown>) => ({ ...l, timestamp: when });

/** A home of its own, and a reader over it. Each `count` hands the last one's answer back, as history.json does: through JSON. */
export function counter(options: Partial<ClaudeReaderOptions> = {}) {
  const home = tempRoot();
  const claudeDir = path.join(home, ".claude");
  fs.mkdirSync(path.join(claudeDir, "projects"), { recursive: true });
  const read = claudeCodeReader({ claudeDir, home, names, touchedTools: defaults.touchedTools, shellTools: defaults.shellTools, settings: [path.join(claudeDir, "settings.json")], scratch: [], sshHost: async (remote) => remote, ...options });
  let previous: AgentUsage | undefined;
  const logged: string[] = [];
  return {
    home,
    claudeDir,
    logged,
    async count(now: string, outOfTime = () => false): Promise<AgentUsage> {
      const answer = await read({ now: new Date(now), previous, log: (l) => logged.push(l), outOfTime });
      previous = JSON.parse(JSON.stringify(answer)) as AgentUsage;
      return answer;
    },
    /** A lead's transcript, written whole. */
    lead: (id: string, lines: (Record<string, unknown> | string)[]) => session(home, id, lines),
    append(file: string, ...lines: Record<string, unknown>[]) {
      fs.appendFileSync(file, lines.map((l) => JSON.stringify(l) + "\n").join(""));
    },
  };
}

/** What a day's numbers add up to, over all days. */
export function sum(u: AgentUsage) {
  const out = { started: 0, active: 0, subagents: 0, written: 0, newRead: 0, reRead: 0, skills: 0, conflicts: 0, unplaced: 0 };
  for (const d of Object.values(u.days)) {
    out.started += d.started;
    out.active += d.active;
    out.subagents += d.subagents;
    out.conflicts += d.conflicts;
    out.unplaced += d.unplaced;
    out.skills += Object.values(d.skills).reduce((a, b) => a + b, 0);
    for (const t of Object.values(d.tokens)) (out.written += t.written), (out.newRead += t.newRead), (out.reRead += t.reRead);
  }
  return out;
}
