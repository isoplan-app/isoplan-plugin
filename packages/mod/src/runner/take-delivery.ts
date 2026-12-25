// How a take accepted on a handover's page, or in the band, reaches the session it is for
// (take-in-session.ts): each coding agent takes a turn from outside in its own way, or not at all.
// Claude Code's is here: its hooks module runs the take command as the person typing it would.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { takenFrom } from "../data-layer/owner-messages.js";
import type { MessageTaken } from "../lines.js";
import type { Hooked } from "../pipe/server.js";

export interface TakeDelivery {
  /** Whether this session can be given a turn from Isoplan at all. Asked before anything else is checked, so it answers from what is known. */
  can(hooked: Hooked): boolean;
  /**
   * Has the session take the handover as its next turn: whether it went in, or waits for the running
   * turn, or why not; null when the session didn't say. `command` is what the person would type for it.
   * Everything that would refuse the take has been checked by then.
   */
  give(hooked: Hooked, take: { code: string; command: string }): Promise<MessageTaken | null>;
}

export interface ByOwnerMessage {
  /** Where the hooks modules write whether they took the take. */
  dir: string;
  /** How long the hooks module has to say, in ms. */
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Claude Code's: an owner-message line to the session's hooks module, as a message its owner sends from the floor goes. */
export const byOwnerMessage = ({ dir, waitMs, sleep }: ByOwnerMessage): TakeDelivery => ({
  can: (hooked) => hooked.messages,
  async give(hooked, { command }) {
    const file = path.join(dir, `${randomUUID()}.json`);
    await fs.mkdir(dir, { recursive: true });
    try {
      hooked.send({ type: "owner-message", session: hooked.session, text: command, file });
      return await takenFrom(file, readOnce, sleep, waitMs);
    } finally {
      await fs.rm(file, { force: true }).catch(() => {});
    }
  },
});

// The file's JSON text, which goes once it is read; null while it isn't there or doesn't parse yet.
async function readOnce(file: string): Promise<string | null> {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  try {
    JSON.parse(text ?? "");
  } catch {
    return null;
  }
  await fs.rm(file, { force: true }).catch(() => {});
  return text;
}
