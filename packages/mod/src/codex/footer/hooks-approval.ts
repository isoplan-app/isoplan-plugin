// Whether Isoplan's hooks run in a session (`Shown.hooks`): the footer offers no number and no code before
// that is known, since typing one would only tell the model a number.
//
// - A hook of the session's that came is proof that this one runs. The person lets each run by itself, so while
//   Codex lists another of Isoplan's that they haven't let run, the session is told of in part (`partly-approved`).
// - Until one does, which is with the first prompt at the earliest, Codex is asked (list-hooks.ts), and
//   again whenever its files say something may have changed.
// - Codex reads its hooks as a session opens. A session opened before the person let them run goes on
//   without (tested, in a window with a server of its own; only Codex's shared one hands them to sessions
//   already open), so what was true as the session was first seen is what counts for it. Where Isoplan put
//   them in just then, it opened without them, though Codex may list them as approved at once: it keeps
//   what the person said of hooks that were taken out and are back.

import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { HOOK_TOOL, SERVER } from "../hook-tool/hook-entries.js";
import type { HooksState } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import type { ListHooks } from "./list-hooks.js";

export interface HooksApprovalOptions {
  /** CODEX_HOME, where Codex keeps its hooks, and in its settings which of them may run. */
  codexHome: string;
  listHooks: ListHooks;
  /** How long to wait before asking again when Codex couldn't be asked. */
  retryMs: number;
  now?: () => number;
}

export interface HooksApproval {
  /** The session is on a screen. It settles once `Shown.hooks` says what is known, and never fails; the footer doesn't wait for it. */
  look(thread: Thread): Promise<void>;
  /** One of the session's hooks came. */
  came(thread: Thread): void;
  /** This process's sessions, `threads` and any it gets later, opened before the hooks were in Codex's files (install/install.ts). */
  openedWithout(threads: Thread[], is: "missing" | "not-approved"): void;
}

export type Listed = "missing" | "not-approved" | "turned-off" | "approved";

export function createHooksApproval({ codexHome, listHooks, retryMs, now = Date.now }: HooksApprovalOptions): HooksApproval {
  // The sessions seen, and whether the hooks run in each.
  const running = new Map<string, boolean>();
  // Those a hook came of.
  const proven = new Set<string>();
  // Those that had all of them, as far as Codex's list goes: what a session has isn't taken from it by a later change to the files.
  const complete = new Set<string>();
  let openWithout = false;
  let listed: { is: Listed; files: string } | null = null;
  let failedAt = -Infinity;
  let asking = false;

  /** What a session has in which hooks run. */
  const having = (thread: Thread): HooksState => {
    if (listed && listed.is !== "not-approved") complete.add(thread.id);
    return !listed || complete.has(thread.id) ? "approved" : "partly-approved";
  };
  const conclude = (thread: Thread) => {
    if (!listed) return;
    if (!running.has(thread.id)) running.set(thread.id, !openWithout && (listed.is === "approved" || listed.is === "turned-off"));
    thread.shown.hooks = listed.is === "turned-off" ? "turned-off" : running.get(thread.id) ? having(thread) : listed.is === "missing" ? "missing" : "not-approved";
  };

  return {
    async look(thread) {
      if (asking) return;
      asking = true;
      const files = (await Promise.all(["hooks.json", "config.toml"].map((name) => fs.stat(path.join(codexHome, name)).catch(() => null)))).map(stamp).join();
      if (listed?.files !== files && now() - failedAt >= retryMs) {
        const hooks = await listHooks(thread.folder ?? codexHome);
        if (hooks) listed = { is: whatIs(hooks), files };
        else failedAt = now();
      }
      asking = false;
      conclude(thread);
    },
    came(thread) {
      running.set(thread.id, true);
      proven.add(thread.id);
      if (thread.shown.hooks !== "turned-off") thread.shown.hooks = having(thread);
    },
    openedWithout(threads, is) {
      openWithout = true;
      for (const thread of threads) {
        if (proven.has(thread.id)) continue;
        running.set(thread.id, false);
        thread.shown.hooks = is;
      }
    },
  };
}

const stamp = (file: Stats | null) => (file ? `${file.mtimeMs}/${file.size}` : "none");

/** What Codex's own list of its hooks says of Isoplan's. */
export function whatIs(hooks: Record<string, unknown>[]): Listed {
  const ours = hooks.filter((hook) => hook.server === SERVER && hook.tool === HOOK_TOOL);
  // The one the person's own words come through; a Codex may not know every other.
  if (!ours.some((hook) => hook.eventName === "userPromptSubmit")) return "missing";
  if (ours.some((hook) => hook.trustStatus !== "trusted" && hook.trustStatus !== "managed")) return "not-approved";
  return ours.some((hook) => hook.enabled === false) ? "turned-off" : "approved";
}
