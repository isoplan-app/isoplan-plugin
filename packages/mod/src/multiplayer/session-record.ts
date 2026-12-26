// A record this computer keeps of some of its own sessions (isoplan-app#530): one small JSON file in the
// runner's folder, one entry for each session, by its bare uuid, read once and held in memory. What is
// particular about a colleague's session (colleague-sessions.ts) and an owner's (owner-sessions.ts) holds
// from here, never from what an office says, so none of it waits on an office or ends with one.
//
// A file that can't be read just now is read again at the next use, and never written over unread. A
// damaged one is moved aside under another name, for a person to look at, and a new one is begun. Until
// it could be read, or after such damage until the runner starts again, the record isn't whole: whoever
// asks it then can't take a session it doesn't know for an ordinary one.
//
// An entry is never removed: a session can be resumed for as long as its conversation is kept on this
// computer. Each is some 150 bytes.

import fs from "node:fs";
import { writeJson } from "../runner/expert-state.js";

export interface SessionRecord<T extends { session: string }> {
  /** Reads the file, before anything asks for a session. */
  load(): Promise<void>;
  /** Records the session, in place of any entry it has, on disk before it resolves; rejects when it couldn't. */
  add(entry: T): Promise<void>;
  /** The entry of the bare uuid `session`, or null. */
  get(session: string): T | null;
  /** Whether it holds any session. */
  any(): boolean;
  /** Whether it held no session that `get` doesn't know. */
  isWhole(): boolean;
}

export interface SessionRecordOptions<T> {
  file: string;
  /** What the file says of itself. */
  about: string;
  isEntry(value: unknown): value is T;
  /** Whose sessions they are, as the log names them. */
  whose: string;
  /** For a script beside the runner, whose file it is: a damaged one is left where it is. */
  onlyReads?: true;
  log(text: string): void;
}

export function createSessionRecord<T extends { session: string }>({ file, about, isEntry, whose, onlyReads, log }: SessionRecordOptions<T>): SessionRecord<T> {
  const sessions = new Map<string, T>();
  let isRead = false;
  let wasDamaged = false;
  let logged = "";
  let writing = Promise.resolve();

  // Said once, however often it is tried again.
  const couldnt = (what: string, err: unknown) => {
    const text = `couldn't ${what} ${file}: ${(err as Error).message}. Until that works, which are ${whose} sessions isn't known, and on a computer with more than one office, what sessions say goes to none of them`;
    if (text !== logged) log(text);
    logged = text;
    return false;
  };

  /** Whether the file has been read, now or before. Not awaited, so whoever asks for a session gets it from the file. */
  function read(): boolean {
    if (isRead) return true;
    let text: string | null = null;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return couldnt("read", err);
    }
    const listed = text === null ? [] : listedIn(text);
    if (!listed && !onlyReads) {
      const aside = `${file}.damaged-${Date.now()}`;
      try {
        fs.renameSync(file, aside);
      } catch (err) {
        return couldnt("move aside the damaged", err);
      }
      log(`${file} is damaged, so it is kept as ${aside} and a new one is begun: which were ${whose} sessions before now isn't known any more. On a computer with more than one office, what sessions say goes to none of them until the Isoplan app starts again`);
    }
    wasDamaged = !listed;
    for (const s of (listed ?? []).filter(isEntry)) sessions.set(s.session, s);
    isRead = true;
    return true;
  }

  return {
    load: async () => void read(),
    add(entry) {
      const write = writing.then(async () => {
        // Never written over unread: that would forget the sessions it holds.
        if (!read()) throw new Error(`${file} can't be read now`);
        await writeJson(file, { about, version: 1, sessions: [...new Map(sessions).set(entry.session, entry).values()] });
        sessions.set(entry.session, entry);
      });
      writing = write.catch(() => {});
      return write;
    },
    get: (session) => (read(), sessions.get(session) ?? null),
    any: () => read() && sessions.size > 0,
    isWhole: () => read() && !wasDamaged,
  };
}

/** The sessions a record's text lists, or null when it is damaged. */
function listedIn(text: string): unknown[] | null {
  try {
    const listed = (JSON.parse(text) as { sessions?: unknown } | null)?.sessions;
    return Array.isArray(listed) ? listed : null;
  } catch {
    return null;
  }
}
