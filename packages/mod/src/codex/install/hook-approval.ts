// Whether the person has let Isoplan's hooks run, asked from outside Codex: the program that connects a
// computer says what is left to do in Codex, which is nothing where they have. Codex keeps the answer for
// each hook as a hash of its own making, so it is asked, not worked out: `codex app-server`, its own way
// for other programs, lists the hooks of a CODEX_HOME with what the person said of each.
//
// It is a second Codex beside the person's, for a tenth of a second and with no window, and it is to do
// nothing but answer: without its plugins, which it would look for updates of, and out of reach of
// Codex's remote control.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { CodexRecord } from "../../runner/codex-record.js";
import { HOOK_ENTRIES, SERVER } from "../hook-tool/hook-entries.js";

const ANSWER_MS = 15000;

interface ListedHook {
  server?: string;
  pluginId?: string | null;
  enabled: boolean;
  trustStatus: string;
}

function listHooks({ command, home }: CodexRecord, waitMs: number): Promise<ListedHook[] | null> {
  return new Promise((resolve) => {
    const env = { ...process.env, CODEX_HOME: home, CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1" };
    const codex = spawn(command[0]!, [...command.slice(1), "-c", "features.plugins=false", "app-server"], { cwd: home, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const done = (hooks: ListedHook[] | null) => {
      clearTimeout(timer);
      resolve(hooks);
      codex.stdin.end();
      codex.kill();
    };
    const timer = setTimeout(() => done(null), waitMs);
    const say = (message: object) => codex.stdin.write(JSON.stringify(message) + "\n");
    codex.on("error", () => done(null)).on("exit", () => done(null));
    codex.stdin.on("error", () => {});
    createInterface({ input: codex.stdout }).on("line", (line) => {
      try {
        const { id, result } = JSON.parse(line) as { id?: number; result?: { data?: { hooks: ListedHook[] }[] } };
        if (id === 1) {
          say({ method: "initialized" });
          say({ id: 2, method: "hooks/list", params: { cwds: [home] } });
        } else if (id === 2) done(result?.data?.[0]?.hooks ?? null);
      } catch {
        // Not a message.
      }
    });
    say({ id: 1, method: "initialize", params: { clientInfo: { name: "isoplan", title: "Isoplan", version: "1" }, capabilities: { experimentalApi: true } } });
  });
}

/** Whether every hook of Isoplan's in this Codex runs: each is there, on, and approved as it is now. Null when Codex doesn't say. */
export async function areHooksApproved(codex: CodexRecord, waitMs = ANSWER_MS): Promise<boolean | null> {
  const ours = (await listHooks(codex, waitMs))?.filter((hook) => hook.server === SERVER && !hook.pluginId);
  return ours ? ours.length >= Object.keys(HOOK_ENTRIES).length && ours.every((hook) => hook.enabled && hook.trustStatus === "trusted") : null;
}
