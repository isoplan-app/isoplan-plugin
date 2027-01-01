// A Codex session's one lasting connection to Isoplan's app on this computer, over the same client as a
// Claude Code session's (pipe/client.ts), but in this process: Codex's MCP servers may open pipes, where
// Claude Code's hooks module may not. It says hello as a Codex session, takes in every line that comes
// back (lines.ts), and connects again whenever the connection goes, starting the app if it isn't running.
//
// - Only a session's lead has one: a subagent's hooks come to a server of its own, which sends them under
//   its lead's session, and would take the session from its lead by saying hello for it.
// - With no office on this computer it waits for one before anything else (pipe/office-wait.ts).
// - As a new version comes, the app from before may still be ending, with the session's link, while the new
//   one is asked and told everything else. The link is moved as soon as that shows, since Codex may end this
//   process for the new version's a moment later, and what the app hasn't been told by then is lost.
// - It ends with the process: Codex says nothing when a session ends.

import { SUPERSEDED_RECHECK_MS, type DataLayerLine } from "../../lines.js";
import { relay } from "../../pipe/client.js";
import { waitForOffice } from "../../pipe/office-wait.js";
import { sessionEnv } from "../../pipe/pipe.js";
import type { Thread } from "../thread/thread.js";
import { takeLine } from "./lines.js";
import type { FindApp } from "./takes-codex.js";

export interface LinkOptions {
  claudeDir: string;
  /** The plugin's folder and version, as this process was started with. */
  plugin: { root: string; version: string };
  findApp: FindApp;
  /** An app that is too old is what Claude Code's own Isoplan puts here (older-in-claude-code.ts). */
  isOlderInClaudeCode(): Promise<boolean>;
  hasOffice(): Promise<boolean>;
  retryMs(): Promise<number>;
  /** The footer's remind-me-later choices, from config.json. */
  remindLater(): Promise<{ minutes: number[]; tomorrowHour: number }>;
  /** Starts the app unless it is running; what it did. */
  startApp(): Promise<string | null>;
  /** A line came for the thread, after it was taken in: for the parts with something to do about it. */
  onLine(thread: Thread, line: DataLayerLine): void;
  say(text: string): void;
  sleep?: (ms: number) => Promise<void>;
}

export interface Link {
  /** Connects the thread's session, unless it is or is being. Its folder must be known. */
  connect(thread: Thread): void;
  /** The app said it hasn't the session, or couldn't be asked: settles once it has, or false when it hasn't within `ms`. */
  connected(thread: Thread, ms: number): Promise<boolean>;
  stop(): void;
}

/** Whether the app has the session; null while it may yet. */
const has = ({ shown: { app, isConnected } }: Thread): boolean | null => (app === "up" ? true : isConnected === false || (app !== "connecting" && app !== "down") ? false : null);

export function createLink(o: LinkOptions): Link {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const linked = new Set<string>();
  const waiting = new Map<string, Set<() => void>>();
  // Ends a session's wait before it asks for itself back from another window, by its id.
  const askBack = new Map<string, () => void>();
  // The app each session's link is with, by its token.
  const through = new Map<string, { token: string; leave: () => void }>();
  let isStopped = false;

  async function run(thread: Thread): Promise<void> {
    const since = Date.now();
    let tooOld: "too-old" | "too-old-in-claude-code" | null = null;
    const out = (line: DataLayerLine) => {
      takeLine(thread, line);
      if (tooOld && thread.shown.app === "down") thread.shown.app = tooOld;
      for (const settle of waiting.get(thread.id) ?? []) settle();
      waiting.delete(thread.id);
      o.onLine(thread, line);
    };
    const goOn = () => !isStopped;
    const readInfo = async () => {
      const app = await o.findApp();
      tooOld = app !== "too-old" ? null : (await o.isOlderInClaudeCode()) ? "too-old-in-claude-code" : "too-old";
      if (tooOld) thread.shown.app = tooOld;
      return app === "too-old" ? null : app;
    };
    if (!(await waitForOffice({ hasOffice: o.hasOffice, out, goOn, retryMs: o.retryMs, sleep }))) return;
    out({ type: "connection", connected: true });
    const { minutes, tomorrowHour } = await o.remindLater();
    out({ type: "remind-later-choices", minutes, tomorrowHour });
    while (goOn()) {
      const { root, version } = o.plugin;
      const ended = await relay({
        claudeDir: o.claudeDir,
        hello: { session: thread.session, source: "codex", cwd: thread.folder!, since, messages: false, rejections: true, multiplayer: true, agreesOnConflicts: true, root, version, env: sessionEnv(process.env) },
        out,
        goOn,
        startRunner: o.startApp,
        say: o.say,
        retryMs: o.retryMs,
        readInfo,
        sleep,
        through: ({ token }, leave) => void through.set(thread.id, { token, leave }),
      });
      if (ended === "stopped") return;
      await Promise.race([sleep(SUPERSEDED_RECHECK_MS), new Promise<void>((resolve) => askBack.set(thread.id, resolve))]);
      askBack.delete(thread.id);
    }
  }

  return {
    connect(thread) {
      if (linked.has(thread.id) || thread.session !== thread.id || !thread.folder) return;
      linked.add(thread.id);
      run(thread).catch((err: unknown) => {
        o.say(`the link to Isoplan's app stopped: ${String((err as Error)?.stack ?? err)}`);
        // The next footer read or hook starts it again.
        linked.delete(thread.id);
      });
    },
    async connected(thread, ms) {
      // Another window had it, and has gone.
      if (askBack.has(thread.id)) {
        thread.shown.app = "connecting";
        askBack.get(thread.id)!();
      }
      const app = await o.findApp();
      const now = through.get(thread.id);
      if (thread.shown.app === "up" && now && app && app !== "too-old" && app.token !== now.token) {
        through.delete(thread.id);
        takeLine(thread, { type: "runner", state: "up" });
        now.leave();
      }
      const until = AbortSignal.timeout(ms);
      while (has(thread) === null && !until.aborted)
        await new Promise<void>((resolve) => {
          const settles = waiting.get(thread.id) ?? new Set();
          waiting.set(thread.id, settles.add(resolve));
          until.addEventListener("abort", () => resolve(), { once: true });
        });
      return has(thread) === true;
    },
    stop() {
      isStopped = true;
    },
  };
}
