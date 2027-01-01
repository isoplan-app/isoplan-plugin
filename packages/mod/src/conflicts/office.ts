// One office, as one session talks to it about conflicts (isoplan-app#490): what it asked and has no
// answer to yet goes again each time the connection is back, as the protocol has it, so nothing is lost
// to one that drops.

import type { ConflictCheckedMessage, ConflictCheckMessage, ConflictOutcomeAnswerMessage, ConflictOutcomeMessage } from "@isoplan/protocol";
import type { ConflictsSent, SendToOffice } from "./messages.js";

type Asked = ConflictCheckMessage | ConflictOutcomeMessage;
type Answer = ConflictCheckedMessage | ConflictOutcomeAnswerMessage;

export interface Office {
  server: string;
  /** False when it isn't connected. */
  send: SendToOffice;
  isConnected(): boolean;
  /** The answer to a check, whenever it comes; null when the conflict was over before it did, or was asked about again. */
  check(message: ConflictCheckMessage): Promise<ConflictCheckedMessage | null>;
  outcome(message: ConflictOutcomeMessage): Promise<ConflictOutcomeAnswerMessage | null>;
  /** Whether this one is still to be answered: it goes again by itself. */
  waitsFor(message: ConflictOutcomeMessage): boolean;
  /** Whether anything waited for this answer. */
  answered(message: Answer): boolean;
  /** A connection, whose welcome says that the office takes these messages. */
  connected(send: SendToOffice): void;
  /** The connection dropped: what waits goes again on the next. */
  disconnected(): void;
  /** Nothing more is waited for about this conflict. */
  forget(id: string): void;
  /** Its comparison isn't waited for any more. */
  forgetCheck(id: string): void;
  /** The session's connection ended for good. */
  gone(): void;
}

const keyOf = (message: Asked | Answer) => ("key" in message ? `outcome ${message.id} ${message.key}` : `check ${message.id}`);

/** Whether it is the answer to what waits. One to an earlier comparison isn't, nor is the key that this one goes by already, sent twice. One that names no check ends whatever is asked. */
function answers(asked: Asked, answer: Answer): boolean {
  if (asked.type !== "conflict-check" || answer.type !== "conflict-checked") return true;
  if (answer.answers !== undefined && answer.answers !== asked.publicKey) return false;
  return answer.result !== "key" || answer.publicKey !== asked.numbers?.exchange;
}

export function createOffice(server: string): Office {
  const nowhere: SendToOffice = () => false;
  let send = nowhere;
  const waiting = new Map<string, { message: Asked; resolve(answer: Answer | null): void }>();
  const ask = <A extends Answer>(message: Asked): Promise<A | null> => {
    waiting.get(keyOf(message))?.resolve(null);
    return new Promise((resolve) => {
      waiting.set(keyOf(message), { message, resolve: resolve as (answer: Answer | null) => void });
      send(message);
    });
  };
  const settle = (key: string, answer: Answer | null) => {
    const one = waiting.get(key);
    waiting.delete(key);
    one?.resolve(answer);
    return !!one;
  };
  return {
    server,
    send: (message: ConflictsSent) => send(message),
    isConnected: () => send !== nowhere,
    check: ask<ConflictCheckedMessage>,
    outcome: ask<ConflictOutcomeAnswerMessage>,
    waitsFor: (message) => waiting.has(keyOf(message)),
    answered(message) {
      const asked = waiting.get(keyOf(message))?.message;
      return !!asked && answers(asked, message) && settle(keyOf(message), message);
    },
    connected(now) {
      send = now;
      for (const { message } of waiting.values()) send(message);
    },
    disconnected: () => void (send = nowhere),
    forget(id) {
      for (const [key, { message }] of waiting) if (message.id === id) settle(key, null);
    },
    forgetCheck: (id) => void settle(`check ${id}`, null),
    gone() {
      send = nowhere;
      for (const key of [...waiting.keys()]) settle(key, null);
    },
  };
}
