// The Codex answerer: answers from a fork of a session's lead, never saved.
//
//   codex exec -s read-only --disable hooks --disable plugins --disable apps --disable shell_tool --disable unified_exec
//     -c notify=[] -c approval_policy="never" -c mcp_servers.<each>.enabled=false --skip-git-repo-check -m <model>
//     fork --json --ephemeral <session> -
//
// Seen with Codex 0.180.0 (24 Dec 2026):
// - `-s` goes before `fork`, which doesn't take it. With it, and the shell off, the model can change and
//   run nothing: this is the nearest to no tools at all.
// - The session's own file stays as it was, byte for byte, also while the session is open and mid-turn.
// - Hooks, plugins (Isoplan's own with them), connectors and the person's `notify` program have a switch
//   each. The person's MCP servers have none, so each is turned off by its name (codex-mcp-servers.ts).
// - A fork answers with the model of the person's settings unless it is told one. The session's own can
//   reuse what is cached of its context.
// - It takes one prompt, as a fork that isn't saved can't be gone on with: the instructions and the
//   request go together (prompts/instructions-codex.md). It reads them until stdin closes.
// - What it says it used counts the whole session from its start, so what a fork used isn't known.
// - A line of the type `error` is also a retry or a warning: only `turn.failed`, or its end, is a failure.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Answered, Answerer, FailureKind, Lead } from "./answerer.js";
import { forkEnv, hiddenSpawn, killTree, type Spawn, type Track } from "./claude.js";
import { isUnknownServer, mcpServersOf, withoutMcpServers } from "./codex-mcp-servers.js";
import type { CodexRecord } from "./codex-record.js";
import { fill } from "./prompts.js";
import { namedSession } from "./reported-session.js";

// The end of the fork's stderr kept for the local log.
const STDERR_CHARS = 2000;
// How long a fork that has answered gets to exit by itself.
const EXIT_GRACE_MS = 5000;

/** Every argument of the fork's command line, after what runs Codex. `model` is null for the one of the person's settings. */
export function codexForkArgs(thread: string, model: string | null, servers: string[]): string[] {
  return [
    "exec",
    "-s",
    "read-only",
    ...["hooks", "plugins", "apps", "shell_tool", "unified_exec"].flatMap((feature) => ["--disable", feature]),
    "-c",
    "notify=[]",
    "-c",
    'approval_policy="never"',
    ...withoutMcpServers(servers),
    "--skip-git-repo-check",
    ...(model ? ["-m", model] : []),
    "fork",
    "--json",
    "--ephemeral",
    thread,
    "-",
  ];
}

/** The variables Codex sets for what a session of its runs, which tie them to that session and its sandbox. */
const CODEX_ENV_DROPPED = ["CODEX_THREAD_ID", "CODEX_SESSION_ID", "CODEX_TOOL_CALL_ID", "CODEX_PERMISSION_PROFILE", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_CI"];

/** The environment of a Codex Isoplan runs for itself: this one's, less what ties it to a session, with the person's Codex folder. */
export function codexEnv(env: Record<string, string | undefined>, home: string): Record<string, string> {
  const kept = Object.entries(forkEnv(env)).filter(([name]) => !CODEX_ENV_DROPPED.includes(name));
  return { ...Object.fromEntries(kept), CODEX_HOME: home };
}

export interface CodexAnswererOptions {
  /** Where Codex is on this computer, or null when that isn't known. */
  codex: () => Promise<CodexRecord | null>;
  /** What is known of a session's lead, by the session's bare id; null when it isn't known here. */
  lead: (session: string) => Promise<Lead | null>;
  /** The model a session works with; null while that isn't known. */
  model: (session: string) => string | null;
  /** What a fork is asked, with {{request}} for the request (prompts/instructions-codex.md). */
  prompt: () => Promise<string>;
  spawn?: Spawn;
  env?: Record<string, string | undefined>;
  /** Records each fork in the process registry while it runs. */
  track?: Track;
}

export function createCodexAnswerer({ codex, lead, model, prompt, spawn = hiddenSpawn, env = process.env, track }: CodexAnswererOptions): Answerer {
  const running = new Set<ChildProcessWithoutNullStreams>();
  const idOf = (session: string): string | null => {
    const named = namedSession(session);
    return named?.source === "codex" ? named.id : null;
  };
  const failed = (kind: FailureKind, detail: string): Answered => ({ ok: false, kind, detail, usage: null });

  return {
    async lead(session) {
      const id = idOf(session);
      return id ? lead(id) : null;
    },
    async ask(session, { cwd }, { request, timeoutMs }) {
      const id = idOf(session);
      if (!id) return failed("not-set-up", `${session} isn't a Codex session that can be forked here`);
      const found = await codex();
      if (!found) return failed("no-codex", "it isn't known here where Codex is: Isoplan learns it as a Codex session opens");
      const asked = fill(await prompt(), { request });
      const until = Date.now() + timeoutMs;
      const start = (args: string[]) => {
        const child = spawn([...found.command, ...args], { cwd, env: codexEnv(env, found.home) });
        running.add(child);
        child.on("close", () => running.delete(child));
        track?.(child, { kind: "fork", session, folder: cwd });
        return child;
      };
      try {
        const once = async () => drive(start(codexForkArgs(id, model(id), await mcpServersOf(start, until - Date.now()))), asked, until - Date.now(), timeoutMs);
        const answered = await once();
        // The person took a server out of their settings in between: the names are read once more.
        return !answered.ok && isUnknownServer(answered.detail) ? await once() : answered;
      } catch (err) {
        return failed("not-set-up", `couldn't start codex: ${(err as Error).message}`);
      }
    },
    close() {
      for (const child of running) killTree(child);
      running.clear();
    },
  };
}

/** Gives a started fork its prompt, and settles with its answer, a failure or the timeout, which `ms` are left of. */
function drive(child: ChildProcessWithoutNullStreams, prompt: string, ms: number, timeoutMs: number): Promise<Answered> {
  return new Promise((resolve) => {
    let buffer = "";
    let stderr = "";
    let said = "";
    let isDone = false;

    const finish = (answered: Answered) => {
      if (isDone) return;
      isDone = true;
      clearTimeout(timer);
      resolve(answered);
      // One that has answered should exit by itself now; one that doesn't is ended.
      setTimeout(() => killTree(child), EXIT_GRACE_MS).unref();
    };
    const fail = (kind: FailureKind, detail: string) => finish({ ok: false, kind, detail, usage: null });
    const timer = setTimeout(() => {
      fail("timed-out", `no answer within ${Math.round(timeoutMs / 1000)} s`);
      killTree(child);
    }, ms);

    const onEvent = (e: Record<string, any>) => {
      if (e.type === "item.completed" && e.item?.type === "agent_message" && typeof e.item.text === "string") said = e.item.text.trim();
      else if (e.type === "turn.failed") fail("failed", `its turn failed: ${String(e.error?.message ?? "it didn't say why")}`);
      else if (e.type === "turn.completed") {
        if (said) finish({ ok: true, text: said, usage: null });
        else fail("failed", "the fork answered with nothing");
      }
    };

    child.stdout.setEncoding("utf8").on("data", (piece: string) => {
      buffer += piece;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        try {
          const e = JSON.parse(line);
          if (e && typeof e === "object") onEvent(e);
        } catch {
          // Not an event.
        }
      }
    });
    child.stderr.setEncoding("utf8").on("data", (piece: string) => (stderr = (stderr + piece).slice(-STDERR_CHARS)));
    // A fork that exits early breaks the pipe; its exit says why.
    child.stdin.on("error", () => {});
    child.on("error", (err) => fail("not-set-up", `couldn't run codex: ${err.message}`));
    child.on("close", (code) => {
      const why = stderr.trim().split("\n").slice(-3).join(" ");
      fail(/not logged in/i.test(why) ? "not-set-up" : "failed", `codex exited${code === null ? "" : ` with code ${code}`} before answering${why ? `: ${why}` : ""}`);
    });
    child.stdin.end(prompt);
  });
}
