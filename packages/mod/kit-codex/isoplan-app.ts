// Isoplan's app on the made-up computer: the plugin's own runner, already connected to the stand-in
// office, started and stopped by the test and not by Isoplan (nothing is installed there to start).

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { agentSessionsDir } from "../src/data-layer/agent-events/saved-state.js";
import { pipeInfoPath } from "../src/pipe/pipe.js";
import type { Computer } from "./made-up-computer.js";
import type { Office } from "./office.js";
import { sleep } from "./screen.js";

export interface IsoplanApp {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Whether what it keeps of its Codex sessions has `text` in it, such as a note that waits for an agent. */
  keeps(text: string): boolean;
  /** The ids of the Codex sessions it knows of. */
  sessions(): string[];
  /** Its log so far. */
  log(): string;
}

/** Connects the computer to `offices`, as Connect does once a person has said yes. */
export function connectComputer({ claudeDir }: Computer, offices: Office[]): void {
  const isoplan = path.join(claudeDir, "isoplan");
  const credential = { credential: "cred", token: "token", tokenExpires: Date.now() + 86_400_000 };
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-1", displayName: "Sam" } }));
  fs.writeFileSync(path.join(isoplan, "config.json"), JSON.stringify({ servers: offices.map(({ url }, i) => ({ label: i ? `Office ${i + 1}` : "Acme", server: url })) }));
  fs.writeFileSync(path.join(isoplan, "pairing.json"), JSON.stringify({ accounts: {}, offices: Object.fromEntries(offices.map(({ url }) => [url, { "claude:acc-1": { server: url, ...credential } }])) }));
}

export function isoplanApp({ claudeDir, env }: Computer, plugin: string): IsoplanApp {
  let app: ChildProcess | null = null;
  const pipe = () => (fs.existsSync(pipeInfoPath(claudeDir)) ? fs.readFileSync(pipeInfoPath(claudeDir), "utf8") : "");
  const log = () => {
    const file = path.join(claudeDir, "isoplan", "logs", "runner.log");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  };
  const folder = agentSessionsDir(claudeDir, "codex");
  const kept = () => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => file.endsWith(".json")) : []);
  return {
    log,
    sessions: () => kept().map((file) => path.basename(file, ".json")),
    keeps: (text) => kept().some((file) => fs.readFileSync(path.join(folder, file), "utf8").includes(text)),
    async start() {
      const before = pipe();
      app = spawn(process.execPath, [path.join(plugin, "dist", "runner.js"), "--claude-dir", claudeDir, "--worker"], { cwd: claudeDir, env, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      for (const end = Date.now() + 30_000; pipe() === before; await sleep(100)) if (Date.now() > end || app.exitCode !== null) throw new Error(`Isoplan's app didn't start:\n${log()}`);
    },
    async stop() {
      const stopping = app;
      app = null;
      if (!stopping || stopping.exitCode !== null) return;
      const ended = new Promise<void>((resolve) => stopping.on("exit", () => resolve()));
      // It ends when whoever started it has gone.
      stopping.stdin!.end();
      const late = setTimeout(() => stopping.kill("SIGKILL"), 10_000);
      await ended;
      clearTimeout(late);
    },
  };
}
