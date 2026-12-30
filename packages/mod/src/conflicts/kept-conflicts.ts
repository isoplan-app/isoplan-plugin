// What this computer keeps of its sessions' open conflicts (isoplan-app#490), so its Isoplan app can go on with
// them once it has started again: the secrets that a conflict's lines and words are sealed with
// (conflict-keys.ts), and what an agent said that no office has answered yet (unsent.ts). All else an office
// tells it again.
//
// One small JSON file for each conflict of each session, in the runner's own folder, which the last uninstall
// removes: written for this person only, as the computer's pairing is. A file's name says nothing of what it is
// about. None of it is ever logged or sent, nor what a damaged file has in it.
//
// It is gone as soon as it isn't needed: the secrets once the conflict has ended, or once the office has said
// nothing of it for as long as it waits for the two. What an agent said, sealed, goes with them, unless no
// office could be told yet: that stays for a week at most, and without the secrets nobody can read it.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ConflictOtherSideSchema, ConflictOutcomeMessageSchema, type ConflictOtherSide, type ConflictOutcomeMessage } from "@isoplan/protocol";
import { readWhole, removeFile, writeWhole } from "../profile/whole-file.js";
import type { About } from "./telling.js";

/** A conflict as one session of this computer has it. */
export interface Whose extends About {
  session: string;
}

/** What an agent said that waits for its answer, and what its app needs to know of the conflict to take that. */
export interface Unsent {
  message: ConflictOutcomeMessage;
  agent: string;
  /** Where the file is, and its name as the agent knows it. */
  path: string;
  file: string;
  with: ConflictOtherSide;
}

export interface KeptConflict extends Whose {
  /** Until when its secrets are kept, by this computer's clock. */
  until: number;
  /** How long its office waits for the two. */
  waitHours: number;
  /** Each exchange by its name, the newest last. */
  exchanges: { name: string; secret: string }[];
  unsent?: Unsent;
}

export interface KeptConflicts {
  /** Reads what was kept, before anything asks for it, and clears out what isn't needed any more, now and from time to time. */
  load(): Promise<void>;
  get(whose: Whose): KeptConflict | undefined;
  /** All of one session's. */
  of(session: string): KeptConflict[];
  /** Keeps what `to` makes of it, or nothing of it when that is null. It holds at once, and is on disk, where it can be, once this resolves; it never rejects. */
  change(whose: Whose, to: (kept: KeptConflict | undefined) => KeptConflict | null): Promise<void>;
}

const CLEAR_MS = 10 * 60 * 1000;
/** How long what an agent said waits for an office that can't be reached. */
const UNSENT_MS = 7 * 24 * 60 * 60 * 1000;
const NAME = /^[0-9a-f]{32}\.json$/;

const fileOf = ({ server, session, id }: Whose) => `${createHash("sha256").update(JSON.stringify([server, session, id])).digest("hex").slice(0, 32)}.json`;

export function createKeptConflicts({ folder, log, now = Date.now }: { folder: string; log(text: string): void; now?: () => number }): KeptConflicts {
  const kept = new Map<string, KeptConflict>();
  let writing = Promise.resolve();
  let logged = "";
  // By its code alone: what a file has in it may be in an error's own words.
  const couldnt = (what: string, err: unknown) => {
    const text = `conflicts: couldn't ${what} what this computer keeps of them (${(err as NodeJS.ErrnoException)?.code ?? "it failed"}). If Isoplan starts again, it may not be able to go on with those that are open`;
    if (text !== logged) log(text);
    logged = text;
  };

  /** As it is by then, so what changes several times meanwhile is written once more at most. */
  const write = (name: string) =>
    (writing = writing.then(async () => {
      const file = path.join(folder, name);
      const one = kept.get(name);
      await (one ? writeWhole(file, { v: 1, ...one }) : removeFile(file)).catch((err) => couldnt("write", err));
    }));

  function change(name: string, to: KeptConflict | null): Promise<void> {
    if (!to && !kept.has(name)) return writing;
    if (to) kept.set(name, to);
    else kept.delete(name);
    return write(name);
  }

  /** What is still needed of it. */
  function needed(one: KeptConflict): KeptConflict | null {
    if (now() < one.until) return one;
    if (!one.unsent || now() >= one.until + UNSENT_MS) return null;
    return one.exchanges.length ? { ...one, exchanges: [] } : one;
  }
  function clear(): void {
    for (const [name, one] of kept) {
      const still = needed(one);
      if (still !== one) void change(name, still);
    }
  }

  /** Does `what` with each file whose name is one of these, or isn't. */
  async function each(isOne: boolean, what: (name: string, file: string) => Promise<void>): Promise<void> {
    const names = await fs.readdir(folder).catch((err) => (err.code === "ENOENT" ? [] : (couldnt("read", err), [])));
    for (const name of names) if (NAME.test(name) === isOne) await what(name, path.join(folder, name)).catch((err) => err.code !== "ENOENT" && couldnt("read", err));
  }
  /** An app that was killed while it wrote one leaves it beside the others, with the secrets in it. Another app may be writing one just now. */
  const clearHalfWritten = () =>
    each(false, async (_name, file) => {
      if (now() - (await fs.stat(file)).mtimeMs > CLEAR_MS) await removeFile(file);
    });

  return {
    async load() {
      await each(true, async (name, file) => {
        const one = asKept(await readWhole(file));
        if (one && fileOf(one) === name) kept.set(name, one);
        else await removeFile(file);
      });
      await clearHalfWritten();
      clear();
      setInterval(() => {
        clear();
        void clearHalfWritten();
      }, CLEAR_MS).unref();
      await writing;
    },
    get(whose) {
      const one = kept.get(fileOf(whose));
      return (one && needed(one)) ?? undefined;
    },
    of: (session) => [...kept.values()].filter((one) => one.session === session).flatMap((one) => needed(one) ?? []),
    change(whose, to) {
      const name = fileOf(whose);
      const one = kept.get(name);
      return change(name, to(one && (needed(one) ?? undefined)));
    },
  };
}

const isText = (v: unknown): v is string => typeof v === "string" && !!v;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What a file says, when it is one of these. */
function asKept(value: Record<string, unknown> | null): KeptConflict | null {
  const { server, session, id, until, waitHours, exchanges, unsent } = value ?? {};
  if (!isText(server) || !isText(session) || !isText(id) || !isNumber(until) || !isNumber(waitHours) || !Array.isArray(exchanges)) return null;
  if (!exchanges.every((e) => isText(e?.name) && isText(e?.secret))) return null;
  const said = asUnsent(unsent as Record<string, unknown> | undefined);
  return { server, session, id, until, waitHours, exchanges: exchanges.map(({ name, secret }) => ({ name, secret })), ...(said && { unsent: said }) };
}

function asUnsent(value: Record<string, unknown> | undefined): Unsent | null {
  const message = ConflictOutcomeMessageSchema.safeParse(value?.["message"]);
  const side = ConflictOtherSideSchema.safeParse(value?.["with"]);
  const { agent, path, file } = value ?? {};
  return message.success && side.success && isText(agent) && isText(path) && isText(file) ? { message: message.data, agent, path, file, with: side.data } : null;
}
