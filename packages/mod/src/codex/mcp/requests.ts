// What Isoplan asks of Codex, in place of answering it: each request's answer is matched to it by its id.
// One that is called off is told to Codex, which then takes its menu away.

import type { RpcError, RpcResponse } from "./json-rpc.js";

export type Answered = { result: unknown } | { error: RpcError } | "called-off";

export interface Requests {
  ask(method: string, params: object, signal: AbortSignal): Promise<Answered>;
  /** An answer of Codex's, to the request of its id. */
  answer(response: RpcResponse): void;
}

export function createRequests(send: (message: object) => void): Requests {
  const waiting = new Map<unknown, (answered: Answered) => void>();
  let next = 1;
  return {
    ask(method, params, signal) {
      if (signal.aborted) return Promise.resolve("called-off");
      const id = next++;
      return new Promise((resolve) => {
        const done = (answered: Answered) => {
          waiting.delete(id);
          signal.removeEventListener("abort", callOff);
          resolve(answered);
        };
        const callOff = () => {
          send({ method: "notifications/cancelled", params: { requestId: id, reason: "no longer needed" } });
          done("called-off");
        };
        signal.addEventListener("abort", callOff, { once: true });
        waiting.set(id, done);
        send({ id, method, params });
      });
    },
    answer({ id, result, error }) {
      waiting.get(id)?.(error ? { error } : { result });
    },
  };
}
