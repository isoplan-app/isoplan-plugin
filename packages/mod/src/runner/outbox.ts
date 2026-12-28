// What a session working on a task, or its lead, sends the office while the office can't be reached
// (ADR 0004: "its messages queue in the Isoplan app until the link returns", isoplan-app#356): a
// report, an escalation, a decision gate, a question to the lead, the lead's answer or its message.
// The runner holds it in memory and sends it again, under the same key, so the office never takes it
// twice, every RETRY_MS until the office answers; one round at a time, since a silent office makes a round
// take longer than that. The agent is told it is held, and so not to send it
// again. Should the office then refuse it, the agent is told why with a `held-ended` line to its hooks
// module, which wakes it once its turn has ended and says beside its words what was held; while no hooks
// module is connected, that waits, as does the line whoever sent it wants its hooks module to have once the
// office took it. What the session's person asked for themselves, ending a multiplayer session
// (isoplan-app#530), is told to them; that one alone outlives the runner, and is taken up again as it
// starts (multiplayer/ends.ts).

import type { Told } from "../pipe/pipe.js";
import type { DataLayerLine, HeldEndedLine } from "../lines.js";
import { heldText, heldRefusedText, type HeldKind } from "../task/text.js";

export const RETRY_MS = 30_000;

/** What sending answered; `offline` when the office couldn't be reached, so nothing was taken; `forPerson` when a refusal's text is for the session's person to read, as it is. */
export type Sent = Told & { offline?: true; forPerson?: true };

/** What a held one is about, for the hooks module to know it by should the office refuse it. */
export type HeldAbout = Pick<HeldEndedLine, "point" | "key" | "multiplayer">;

export interface Outbox {
  /**
   * Sends at once; one the office couldn't take is held and sent again, and the agent is told so. `then`: what
   * it does meanwhile, where that isn't the same for all of that kind. `taken`: what its hooks module is told
   * once the office took one that was held.
   */
  send(what: HeldKind, session: string, attempt: () => Promise<Sent>, more?: { about?: HeldAbout; then?: string; taken?: () => DataLayerLine }): Promise<Told>;
  /** Takes up what an earlier run held: sent soon, and again until the office answers, which is told as one held here is. */
  resume(what: HeldKind, session: string, attempt: () => Promise<Sent>, about?: HeldAbout): void;
  /** How many are held, or wait to be told. */
  held(): number;
  stop(): void;
}

export function createOutbox(o: { hooked(session: string): { send(line: DataLayerLine): void } | null; log(text: string): void; retryMs?: number }): Outbox {
  const retryMs = o.retryMs ?? RETRY_MS;
  const held: { what: HeldKind; session: string; attempt: () => Promise<Sent>; about?: HeldAbout | undefined; taken?: (() => DataLayerLine) | undefined }[] = [];
  const untold: { session: string; line: DataLayerLine }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sending = false;
  let stopped = false;

  // What is left to do after an outcome is out of date once the office took a later one of the same message.
  const outOfDate = (session: string, line: DataLayerLine) => {
    if (line.type !== "multiplayer-outcome-taken") return;
    const before = untold.findIndex((u) => u.session === session && u.line.type === line.type && u.line.point === line.point);
    if (before >= 0) untold.splice(before, 1);
  };
  const tell = () => {
    for (const t of [...untold]) {
      const hooks = o.hooked(t.session);
      if (!hooks) continue;
      hooks.send(t.line);
      untold.splice(untold.indexOf(t), 1);
    }
  };
  const later = () => {
    if (!timer && !sending && !stopped && (held.length || untold.length)) timer = setTimeout(() => void again(), retryMs);
  };
  async function again(): Promise<void> {
    timer = null;
    sending = true;
    for (const h of [...held]) {
      const r = await h.attempt().catch((err: Error): Sent => ({ text: err.message, offline: true }));
      if (r.offline) continue;
      held.splice(held.indexOf(h), 1);
      o.log(`session ${h.session}: the ${h.what} held while the office couldn't be reached went: ${r.failed ? "refused" : "taken"}`);
      if (r.failed) untold.push({ session: h.session, line: { type: "held-ended", what: h.what, ...h.about, ...(r.settled && { settled: true as const }), ...(r.forPerson ? { text: r.text, forPerson: true as const } : { text: heldRefusedText(h.what, r.text) }) } });
      else if (h.taken) {
        const line = h.taken();
        outOfDate(h.session, line);
        untold.push({ session: h.session, line });
      }
    }
    sending = false;
    tell();
    later();
  }

  return {
    async send(what, session, attempt, { about, then, taken } = {}) {
      const { offline, ...r } = await attempt();
      if (!offline) return r;
      held.push({ what, session, attempt, about, taken });
      o.log(`session ${session}: the office couldn't be reached, so its ${what} is held and sent again every ${retryMs / 1000}s: ${r.text}`);
      later();
      // An outcome and an invitation are told to the owner as done, and an outcome is reminded of until it is, so the hooks module must know that they wait.
      return { text: heldText(what, then), ...((what === "outcome" || what === "invitation") && { held: true as const }) };
    },
    resume(what, session, attempt, about) {
      held.push({ what, session, attempt, about });
      if (!timer && !sending && !stopped) timer = setTimeout(() => void again(), 0);
    },
    held: () => held.length + untold.length,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
