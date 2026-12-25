// Asks Codex which hooks it has and which of them the person lets run, which it keeps by a hash only it
// can make: `hooks/list` of a `codex app-server`, started for this one question and ended after it. It
// opens no session, and takes about a tenth of a second. It is to do nothing else: without the person's
// plugins, which it would look for updates of, and out of reach of Codex's remote control.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { isObject } from "../mcp/json-rpc.js";

export interface ListHooksOptions {
  /** How to run Codex, from codex.json; null while that isn't known here. */
  command: () => Promise<string[] | null>;
  /** CODEX_HOME. */
  codexHome: string;
  timeoutMs: number;
  log(text: string): void;
}

/** The hooks of a session in `folder`, as Codex lists them (its HookMetadata); null when it couldn't be asked. It never fails. */
export type ListHooks = (folder: string) => Promise<Record<string, unknown>[] | null>;

export const createListHooks =
  ({ command, codexHome, timeoutMs, log }: ListHooksOptions): ListHooks =>
  async (folder) => {
    const [program, ...before] = (await command()) ?? [];
    if (!program) return null;
    try {
      return await ask([program, ...before, "-c", "features.plugins=false", "app-server"], codexHome, folder, timeoutMs);
    } catch (err) {
      log(`Codex couldn't be asked whether Isoplan's hooks may run: ${(err as Error).message}`);
      return null;
    }
  };

const LIST = 2;

function ask([program, ...args]: string[], codexHome: string, folder: string, timeoutMs: number): Promise<Record<string, unknown>[]> {
  const child = spawn(program!, args, { cwd: codexHome, env: { ...process.env, CODEX_HOME: codexHome, CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1" }, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: timeoutMs });
  const answered = new Promise<Record<string, unknown>[]>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", () => reject(new Error("it ended, or took too long")));
    // It may be gone before all is written, which its exit tells.
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => {
      const { id, result, error } = parsed(line);
      if (error !== undefined) return reject(new Error(JSON.stringify(error)));
      if (id !== LIST) return;
      const [entry] = isObject(result) && Array.isArray(result.data) ? result.data : [];
      if (!isObject(entry) || !Array.isArray(entry.hooks)) return reject(new Error("it answered something else"));
      resolve(entry.hooks.filter(isObject));
    });
  });
  const say = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  say({ id: 1, method: "initialize", params: { clientInfo: { name: "isoplan", title: "Isoplan", version: "1" }, capabilities: { experimentalApi: true } } });
  say({ method: "initialized" });
  say({ id: LIST, method: "hooks/list", params: { cwds: [folder] } });
  return answered.finally(() => child.kill());
}

function parsed(line: string): Record<string, unknown> {
  try {
    const message: unknown = JSON.parse(line);
    return isObject(message) ? message : {};
  } catch {
    return {};
  }
}
