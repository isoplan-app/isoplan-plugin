// Asks Codex which hooks it has and which of them the person lets run, which it keeps by a hash only it
// can make: `hooks/list` of a Codex of its own (interface/app-server.ts), started for this one question
// and ended after it.

import { openAppServer, type AppServer } from "../interface/app-server.js";
import { NoAnswer } from "../interface/calls.js";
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
    const known = await command();
    if (!known?.length) return null;
    let codex: AppServer | null = null;
    try {
      codex = openAppServer({ command: known, home: codexHome }, timeoutMs);
      const answer = await codex.call<unknown>("hooks/list", { cwds: [folder] });
      const [entry] = isObject(answer) && Array.isArray(answer.data) ? (answer.data as unknown[]) : [];
      if (!isObject(entry) || !Array.isArray(entry.hooks)) throw new Error("it answered something else");
      return entry.hooks.filter(isObject);
    } catch (err) {
      log(`Codex couldn't be asked whether Isoplan's hooks may run: ${err instanceof NoAnswer ? "it ended, or took too long" : (err as Error).message}`);
      return null;
    } finally {
      await codex?.close();
    }
  };
