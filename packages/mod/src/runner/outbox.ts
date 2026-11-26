// What a session working on a task, or its lead, sends the office while the office can't be reached
// (ADR 0004: "its messages queue in the Isoplan app until the link returns", isoplan-app#356): a
// report, an escalation, a decision gate, a question to the lead, the lead's answer or its message.
// The runner holds it in memory and sends it again, under the same key, so the office never takes it
// twice, every RETRY_MS until the office answers. The agent is told it is held, and so not to send it
// again. Should the office then refuse it, the agent is told why with a `held-ended` line to its hooks
// module, which wakes it once its turn has ended; while no hooks module is connected, that waits.

import type { Told } from "../pipe/pipe.js";
import type { DataLayerLine } from "../lines.js";
import { heldText, heldRefusedText, type HeldKind } from "../task/text.js";

export const RETRY_MS = 30_000;

/** What sending answered; `offline` when the office couldn't be reached, so nothing was taken. */
export type Sent = Told & { offline?: true };

export interface Outbox {
  /** Sends at once; one the office couldn't take is held and sent again, and the agent is told so. */
  send(what: HeldKind, session: string, attempt: () => Promise<Sent>): Promise<Told>;
  /** How many are held, or wait to be told. */
  held(): number;
  stop(): void;
}

export function createOutbox(o: { hooked(session: string): { send(line: DataLayerLine): void } | null; log(text: string): void; retryMs?: number }): Outbox {
  const retryMs = o.retryMs ?? RETRY_MS;
  const held: { what: HeldKind; session: string; attempt: () => Promise<Sent> }[] = [];
  const untold: { session: string; text: string }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const tell = () => {
    for (const t of [...untold]) {
      const hooks = o.hooked(t.session);
      if (!hooks) continue;
      hooks.send({ type: "held-ended", text: t.text });
      untold.splice(untold.indexOf(t), 1);
    }
  };
  const later = () => {
    if (!timer && !stopped && (held.length || untold.length)) timer = setTimeout(() => void again(), retryMs);
  };
  async function again(): Promise<void> {
    timer = null;
    for (const h of [...held]) {
      const r = await h.attempt().catch((err: Error): Sent => ({ text: err.message, offline: true }));
      if (r.offline) continue;
      held.splice(held.indexOf(h), 1);
      o.log(`session ${h.session}: the ${h.what} held while the office couldn't be reached went: ${r.failed ? "refused" : "taken"}`);
      if (r.failed) untold.push({ session: h.session, text: heldRefusedText(h.what, r.text) });
    }
    tell();
    later();
  }

  return {
    async send(what, session, attempt) {
      const { offline, ...r } = await attempt();
      if (!offline) return r;
      held.push({ what, session, attempt });
      o.log(`session ${session}: the office couldn't be reached, so its ${what} is held and sent again every ${retryMs / 1000}s: ${r.text}`);
      later();
      return { text: heldText(what) };
    },
    held: () => held.length + untold.length,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
