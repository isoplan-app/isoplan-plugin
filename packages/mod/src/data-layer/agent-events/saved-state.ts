// Each session's state on disk, <claude dir>/isoplan/agent-sessions/<source>/<session>.json, so nothing
// is lost when Isoplan's app starts again: there is no transcript to read it from. It never leaves the
// computer, and is readable by this user alone. A note whose words may not stay on this computer isn't in it.
//
// A file is written whole beside its place and moved there, so one is never half written. Saves of one
// session that come while one is being written are made as one, of the state as it is by then.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";
import { STATE_VERSION, type SessionState } from "./session-state.js";

/** The folder the states of `source`'s sessions are in. */
export const agentSessionsDir = (claudeDir: string, source: Source): string => path.join(claudeDir, "isoplan", "agent-sessions", source);

/** Whether `id` can name a file here: a session's bare id as an agent makes one, never a path. */
export const isSessionName = (id: string): boolean => /^[A-Za-z0-9][\w-]{0,127}$/.test(id);

export interface SavedStates {
  /** Every session saved within the last `keepDays` days. Older files are removed. */
  load(keepDays: number, now: number): Promise<SessionState[]>;
  /** Resolves once `state`, as it is now or later, is on disk. A save that fails is logged. */
  save(state: SessionState): Promise<void>;
}

export function savedStates(claudeDir: string, source: Source, log: (text: string) => void): SavedStates {
  const dir = agentSessionsDir(claudeDir, source);
  const writing = new Map<string, Promise<void>>();
  const next = new Map<string, Promise<void>>();

  async function write(state: SessionState): Promise<void> {
    const file = path.join(dir, `${state.id}.json`);
    const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await fs.mkdir(dir, { recursive: true });
      const { notes } = state;
      await fs.writeFile(temp, JSON.stringify({ ...state, notes: { ...notes, waiting: notes.waiting.filter((n) => !n.isNeverSaved) } }), { mode: 0o600 });
      await move(temp, file);
    } catch (err) {
      log(`a ${source} session's state could not be saved: ${(err as Error).message}`);
      await fs.rm(temp, { force: true }).catch(() => undefined);
    }
  }

  function save(state: SessionState): Promise<void> {
    const now = writing.get(state.id);
    if (now) {
      // Whatever is being written may have been read before this change: one more follows it.
      const waiting = next.get(state.id);
      if (waiting) return waiting;
      const after = now.then(() => {
        next.delete(state.id);
        return start(state);
      });
      next.set(state.id, after);
      return after;
    }
    return start(state);
  }

  function start(state: SessionState): Promise<void> {
    const run: Promise<void> = write(state).then(() => {
      // One that waits for this takes its place, so two never write at once.
      if (!next.has(state.id)) writing.delete(state.id);
    });
    writing.set(state.id, run);
    return run;
  }

  return {
    async load(keepDays, now) {
      const states: SessionState[] = [];
      for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
        const file = path.join(dir, name);
        const [, id = "", left] = /^(.*?)\.json(\.\d+\.[0-9a-f]{8}\.tmp)?$/.exec(name) ?? [];
        if (!isSessionName(id)) continue;
        try {
          if (now - (await fs.stat(file)).mtimeMs > keepDays * 86400000) {
            await fs.rm(file, { force: true });
            continue;
          }
          if (left) continue; // from a save that was cut off
          const state = JSON.parse(await fs.readFile(file, "utf8")) as SessionState;
          if (state?.v === STATE_VERSION && state.id === id && state.source === source && state.agents?.[id]) states.push(state);
          else log(`a saved ${source} session wasn't read: ${name} isn't in the form this version saves`);
        } catch (err) {
          log(`a saved ${source} session wasn't read: ${name}: ${(err as Error).message}`);
        }
      }
      return states;
    },
    save,
  };
}

// On Windows a file can't be replaced while something else has it open, such as a virus scan, which lets go soon.
async function move(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      if (tries >= 5 || !["EPERM", "EACCES", "EBUSY"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
      await new Promise((r) => setTimeout(r, 20 * 2 ** tries));
    }
  }
}
