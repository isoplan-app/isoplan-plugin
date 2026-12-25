// How a take accepted on a handover's page reaches an open Codex session: `$isoplan:take <code>` is queued
// as its next prompt, and Isoplan's hook inside Codex does the take as that prompt comes in, as if the
// person had typed it (codex/take).
//
// That a line was stored doesn't say that it will run, and one that is left would run later, after
// something else the person asked, or at once with nobody there to see it. So it is queued only in a
// session that is open on a screen now, which a footer read since the click shows, whose last turn the
// person didn't stop (Codex then waits for them to type), and the page is told that the session has it
// only once the session has begun on something: a take that couldn't be done, which can be over between two
// footer reads, has begun too, and the session says why. Isoplan knows all three from its footer, so in a
// session with another footer the person types the command.

import type { AgentSessions } from "../data-layer/agent-events/sessions.js";
import { leadOf } from "../data-layer/agent-events/session-state.js";
import type { Config } from "../data-layer/config.js";
import type { CodexQueue } from "./codex-queue.js";
import type { TakeDelivery } from "./take-delivery.js";

export interface CodexTakeDeliveryOptions {
  sessions: Pick<AgentSessions, "state" | "footerAt" | "promptAt">;
  config: () => Promise<Pick<Config, "footerFreshSeconds">>;
  queue: CodexQueue;
  /** How long after the click the session has to begin on it, in ms: Codex looks for a line every ten seconds, and the office waits for thirty. */
  waitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const POLL_MS = 200;

export const createCodexTakeDelivery = ({ sessions, config, queue, waitMs = 20_000, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: CodexTakeDeliveryOptions): TakeDelivery => ({
  can: ({ session }) => sessions.footerAt(session) !== null && sessions.state(session) !== null,
  async give({ session }, { command }) {
    const askedAt = now();
    const { footerFreshSeconds } = await config();
    const isShown = () => (sessions.footerAt(session) ?? 0) > askedAt;
    while (!isShown() && now() - askedAt < footerFreshSeconds * 1000) await sleep(POLL_MS);
    const state = sessions.state(session);
    if (!state || !isShown()) return { taken: false, reason: "ended" };
    const { turn } = leadOf(state);
    if (turn.closedBy === "interrupt" && !turn.open) return { taken: false, reason: "no-submit", why: "its last turn was stopped, so it waits for the person" };
    // Something of the person's runs, such as a menu they have open: it goes after that.
    const isBusy = state.ready?.is === false;
    const queuedAt = now();
    const why = await queue(session, command);
    if (why) return { taken: false, reason: "no-submit", why };
    if (isBusy) return { taken: true, queued: true };
    const hasBegun = () => {
      const { ready, prompted } = sessions.state(session) ?? state;
      return prompted || (ready?.is === false && ready.at >= queuedAt) || (sessions.promptAt(session) ?? 0) >= queuedAt;
    };
    for (; now() < askedAt + waitMs; await sleep(POLL_MS)) if (hasBegun()) return { taken: true };
    return null;
  },
});
