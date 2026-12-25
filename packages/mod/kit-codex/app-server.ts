// Codex's own JSON-RPC, over `codex app-server`: how the kit lists what a session would have, and
// trusts hooks without a screen.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { getCodex } from "./get-codex.js";
import type { Computer } from "./made-up-computer.js";

export interface AppServer {
  call<Result>(method: string, params: object): Promise<Result>;
  close(): Promise<void>;
}

export async function openAppServer({ env, repo }: Computer): Promise<AppServer> {
  const child = spawn(getCodex().codex, ["app-server"], { cwd: repo, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const ended = new Promise<void>((resolve) => child.on("exit", () => resolve()));
  const waiting = new Map<number, (answer: { result?: unknown; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id?: number; method?: string; result?: unknown; error?: unknown };
    if (message.id !== undefined && !message.method) waiting.get(message.id)?.(message);
  });
  let id = 0;
  const say = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
  const call = async <Result>(method: string, params: object) => {
    const asked = ++id;
    const answer = await new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
      waiting.set(asked, resolve);
      void ended.then(() => resolve({ error: "codex app-server ended" }));
      say({ id: asked, method, params });
    });
    waiting.delete(asked);
    if (answer.error) throw new Error(`${method}: ${JSON.stringify(answer.error)}`);
    return answer.result as Result;
  };
  await call("initialize", { clientInfo: { name: "isoplan-kit", title: "Isoplan kit", version: "1" }, capabilities: { experimentalApi: true } });
  say({ method: "initialized" });
  return {
    call,
    async close() {
      child.stdin.end();
      child.kill();
      await ended;
    },
  };
}
