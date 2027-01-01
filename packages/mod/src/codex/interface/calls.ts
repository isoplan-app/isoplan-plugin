// The calls of one connection to Codex's interface, and their answers: JSON-RPC, by the ids given out
// here. The connection itself is of its two kinds: a process of Isoplan's own (app-server.ts), or
// Codex's background server (menus/popup/background-server.ts).

import { PROTOCOL_VERSION } from "@isoplan/protocol";
import { isObject } from "../mcp/json-rpc.js";

/** Codex ended, or took longer than it was given; whatever else goes wrong, it said itself. */
export class NoAnswer extends Error {}

export interface Calls {
  /** Rejects when Codex says no, ends, or takes longer than `ms`: by default the connection's own limit, and never with null. */
  call<Result>(method: string, params: object, ms?: number | null): Promise<Result>;
  /** Says who asks, which Codex wants before anything else. Whatever follows needn't wait for its answer. */
  begin(): Promise<unknown>;
  /** One message of Codex's, as it came. */
  heard(text: string): void;
  /** The connection is over: nothing more is answered. */
  ended(): void;
  isOpen(): boolean;
}

export function createCalls(send: (text: string) => void, timeoutMs: number): Calls {
  const waiting = new Map<number, { resolve(result: unknown): void; reject(err: Error): void }>();
  let isOpen = true;
  let id = 0;
  const say = (message: object) => send(JSON.stringify(message));

  const call = async <Result>(method: string, params: object, ms: number | null = timeoutMs): Promise<Result> => {
    const asked = ++id;
    let timer: NodeJS.Timeout | undefined;
    try {
      return (await new Promise<unknown>((resolve, reject) => {
        if (!isOpen) return reject(new NoAnswer(`${method}: the connection ended`));
        waiting.set(asked, { resolve, reject: (err) => reject(err instanceof NoAnswer ? new NoAnswer(`${method}: ${err.message}`) : new Error(`${method}: ${err.message}`)) });
        if (ms !== null) timer = setTimeout(() => waiting.get(asked)?.reject(new NoAnswer("no answer in time")), ms);
        say({ id: asked, method, params });
      })) as Result;
    } finally {
      clearTimeout(timer);
      waiting.delete(asked);
    }
  };

  return {
    call,
    begin() {
      const answered = call("initialize", { clientInfo: { name: "isoplan", title: "Isoplan", version: String(PROTOCOL_VERSION) }, capabilities: { experimentalApi: true } });
      say({ method: "initialized" });
      return answered;
    },
    heard(text) {
      const message = parsed(text);
      // Requests of its own, such as an approval to give, are the window's to answer.
      if (typeof message.id !== "number" || message.method !== undefined) return;
      const asked = waiting.get(message.id);
      if (message.error) asked?.reject(new Error(typeof message.error === "string" ? message.error : JSON.stringify(message.error)));
      else asked?.resolve(message.result);
    },
    ended() {
      isOpen = false;
      for (const { reject } of [...waiting.values()]) reject(new NoAnswer("the connection ended"));
    },
    isOpen: () => isOpen,
  };
}

function parsed(text: string): Record<string, unknown> {
  try {
    const message: unknown = JSON.parse(text);
    return isObject(message) ? message : {};
  } catch {
    return {};
  }
}
