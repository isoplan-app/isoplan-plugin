// What the owner and their agent said, on the colleague's computer (isoplan-app#530): held for one
// colleague's session until its agent has it in its context, which its hooks module says in the file each
// line names. Held in memory alone: after a restart of the runner the office has the owner's computer
// send again from the last one taken.
//
// A hooks module that connects again is sent all that waits, so one may reach it twice; the owner's
// computer may send one twice too, and that is dropped here by its id.

import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { MultiplayerHeardMessage, MultiplayerSaid } from "@isoplan/protocol";
import type { MultiplayerHeardLine, MultiplayerHeardTaken } from "./lines.js";

/** The most messages held for one session, and the most characters: past either the oldest go, and the agent is told some didn't come. */
export const HELD_MAX = 200;
export const HELD_CHARS = 60_000;
// The ids remembered, well past what the owner's computer can send again.
const KNOWN_MAX = 2_000;

export interface Heard {
  /** More came from the office: what is new goes on to the hooks module. */
  came(message: MultiplayerHeardMessage): void;
  /** A hooks module connected, or with null went: it is sent all that waits. */
  hooked(send: ((line: MultiplayerHeardLine) => void) | null): void;
  /** Reads what the hooks module said went in: the time to tell the office, or null with nothing new to tell. */
  taken(): Promise<string | null>;
  /** The agent has the message `said`, and all before it, from this app itself: the time to tell the office, as above. */
  had(said: string): string | null;
  /** What the agent doesn't have yet, oldest first. */
  waiting(): readonly MultiplayerSaid[];
}

export function createHeard({ server, multiplayer, dir }: { server: string; multiplayer: string; dir: string }): Heard {
  let held: MultiplayerSaid[] = [];
  let missed = false; // some before the held ones never came, or were dropped here
  let send: ((line: MultiplayerHeardLine) => void) | null = null;
  const known = new Set<string>();
  const files = new Map<string, string>(); // each line's file → the id of its last message
  const tookAt: string[] = []; // the times of those taken that the office hasn't been told of

  const pass = (said: MultiplayerSaid[], some: boolean) => {
    if (!send || (!said.length && !some)) return;
    const file = path.join(dir, `${randomUUID()}.json`);
    if (said.length) files.set(file, said.at(-1)!.id);
    send({ type: "multiplayer-heard", server, multiplayer, said, ...(some && { missed: true as const }), file });
  };

  const upTo = (id: string) => {
    const index = held.findIndex((s) => s.id === id);
    if (index < 0) return;
    tookAt.push(...held.slice(0, index + 1).map((s) => s.at));
    held = held.slice(index + 1);
    missed = false;
  };

  // Never a time that one still waiting shares or comes before: the owner's computer sends again only what is after it.
  const toTell = () => {
    const waiting = Math.min(...held.map((s) => Date.parse(s.at)));
    const told = tookAt.filter((at) => Date.parse(at) < waiting);
    if (!told.length) return null;
    tookAt.splice(0, tookAt.length, ...tookAt.filter((at) => !told.includes(at)));
    return told.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  };

  return {
    came(message) {
      const news = message.said.filter((s) => !known.has(s.id));
      for (const s of news) known.add(s.id);
      for (const id of known) {
        if (known.size <= KNOWN_MAX) break;
        known.delete(id);
      }
      held.push(...news);
      let chars = held.reduce((n, s) => n + (s.text?.length ?? 0), 0);
      let dropped = false;
      while (held.length > HELD_MAX || (chars > HELD_CHARS && held.length > 1)) {
        chars -= held.shift()!.text?.length ?? 0;
        dropped = true;
      }
      if (message.missed || dropped) missed = true;
      pass(news.filter((s) => held.includes(s)), !!message.missed || dropped);
    },
    hooked(to) {
      send = to;
      pass([...held], missed);
    },
    async taken() {
      for (const [file, last] of [...files]) {
        const until = await untilIn(file);
        if (until === null) {
          // A line whose messages all went in with another one's.
          if (!held.some((s) => s.id === last)) files.delete(file);
          continue;
        }
        files.delete(file);
        upTo(until);
      }
      return toTell();
    },
    had(said) {
      upTo(said);
      return toTell();
    },
    waiting: () => held,
  };
}

// The hooks module's word in `file`, which goes once read; null while there is none, or it is still being written.
async function untilIn(file: string): Promise<string | null> {
  let said: Partial<MultiplayerHeardTaken> | null;
  try {
    said = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
  await fs.rm(file, { force: true }).catch(() => {});
  return typeof said?.until === "string" ? said.until : null;
}
