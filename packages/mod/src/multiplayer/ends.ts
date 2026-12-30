// Ending a multiplayer session from a session (isoplan-app#530), or taking its invitation back, as its
// person asked for: they are told nothing more is passed on, so nothing is, from that moment.
//
// The conversation stops being passed on from this computer at once (in-sessions.ts), and not only once
// the office took it. While the office can't be reached the end is held, and sent again under the same
// key (runner/outbox.ts). It is written down before its person is told that it will end, in <claude
// dir>/isoplan/runner/multiplayer-held-ends.json, with no words of theirs, and those of another coding
// agent's sessions in a file beside it: a restarted runner reads it
// before any session connects, passes nothing on for that multiplayer session either, and sends it again.
// It is gone from there once the office answered it: a link refused for the computer's pairing, or an
// office not in config.json for now, is no answer. One that couldn't be written holds only until the runner
// stops, so its person is told to end it on the floor instead.

import fs from "node:fs/promises";
import path from "node:path";
import { PROTOCOL_VERSION } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { Told } from "../pipe/pipe.js";
import { writeJson } from "../runner/expert-state.js";
import type { Outbox, Sent } from "../runner/outbox.js";
import type { HeldKind } from "../task/text.js";
import { ENDS_ONCE_REACHED, END_NOT_KEPT, heldEndRefusedText, notSentText, unreachableText } from "./answer-text.js";
import type { SessionsMultiplayer } from "./in-sessions.js";
import type { exchange } from "./send.js";

/** The office's code for a multiplayer session that is over already (multiplayer-refusal.ts there). */
export const OVER_ALREADY = "ended";

const WHAT: HeldKind = "end of the multiplayer session";
const ABOUT = "The multiplayer sessions you ended here that your office hasn't heard of yet. Written by Isoplan's runner, which sends each again until the office answers.";

export const heldEndsPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "multiplayer-held-ends.json");

export interface End {
  /** The coding agent the session runs in: Claude Code unless it says. */
  source?: Source;
  /** The session it was asked in, the bare uuid, and its folder. */
  session: string;
  cwd: string;
  server: string;
  multiplayer: string;
  /** The one its person's request came with, so the office takes it once however often it is sent. */
  key: string;
  /** It is the end of a join its person gave up on while its office hadn't answered, so there may be nothing to end, and what comes of it is no news to them. */
  joining?: true;
}

export interface Ends {
  /** Its person asked for it: what they are told while it is held, or when it failed. */
  end(end: End): Promise<Told>;
  /** Takes up those an earlier run held. Before any session connects, so that nothing of theirs is passed on. */
  resume(): Promise<void>;
}

export interface EndsOptions {
  file: string;
  /** The folder with config.json (the runner's copy). */
  appDir: string;
  outbox: Pick<Outbox, "send" | "resume">;
  sessions: Pick<SessionsMultiplayer, "ending">;
  exchange: typeof exchange;
  log(text: string): void;
}

/** The one beside it for sessions of another coding agent than Claude Code: an Isoplan from before them would send each as Claude Code's, be refused, and forget it. */
const othersFile = (file: string) => file.replace(/\.json$/, "-other-agents.json");

const isEnd = (v: unknown): v is End => !!v && typeof v === "object" && (["session", "cwd", "server", "multiplayer", "key"] as const).every((k) => typeof (v as End)[k] === "string");

export function createEnds(o: EndsOptions): Ends {
  const held = new Map<string, End>();
  const read = new Set<string>();
  const fileOf = ({ source }: Pick<End, "source">) => (source && source !== "claude-code" ? othersFile(o.file) : o.file);
  let writing = Promise.resolve();

  async function load(file: string): Promise<void> {
    if (read.has(file)) return;
    const text = await fs.readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? null : Promise.reject(err)));
    let listed: unknown = [];
    try {
      if (text !== null) listed = (JSON.parse(text) as { ends?: unknown } | null)?.ends;
    } catch {
      o.log(`${file} isn't readable JSON, so a multiplayer session ended there may go on: end it on the floor`);
    }
    for (const e of Array.isArray(listed) ? listed.filter(isEnd) : []) held.set(e.key, e);
    read.add(file);
  }

  // One write at a time, never over a file that couldn't be read: that would forget the ends it holds.
  function change(file: string, make: () => void): Promise<void> {
    const write = writing.then(async () => {
      await load(file);
      make();
      await writeJson(file, { about: ABOUT, version: 1, ends: [...held.values()].filter((end) => fileOf(end) === file) });
    });
    writing = write.catch(() => {});
    return write;
  }
  const couldnt = (what: string, file: string) => (err: Error) => (o.log(`couldn't write ${what} ${file}: ${err.message}`), false);
  const keep = ({ source, session, cwd, server, multiplayer, key, joining }: End) =>
    change(fileOf({ source }), () => held.set(key, { ...(source && source !== "claude-code" && { source }), session, cwd, server, multiplayer, key, ...(joining && { joining }) })).then(() => true, couldnt("an end of a multiplayer session into", fileOf({ source })));
  // One left there is only sent once more, and the office says that it is over.
  const forget = (end: End) => change(fileOf(end), () => held.delete(end.key)).then(() => true, couldnt("that an end of a multiplayer session went into", fileOf(end)));

  const attempt = (end: End, state: { held: boolean; kept: boolean }) => async (): Promise<Sent> => {
    const { source, session, cwd, server, multiplayer, key } = end;
    const answer = await o.exchange({ server, ...(source && { source }), session, cwd, appDir: o.appDir, message: { type: "multiplayer-end", v: PROTOCOL_VERSION, key, multiplayer }, key });
    if ("why" in answer && (state.held || answer.offline || answer.stale)) {
      state.held = true;
      state.kept ||= await keep(end);
      return { text: answer.why, offline: true };
    }
    if (state.kept) await forget(end);
    if ((!("why" in answer) && answer.ok) || end.joining) return { text: "" };
    const why = "why" in answer ? unreachableText("end", answer.why) : notSentText("end", answer.instead!);
    // It had ended by itself by the time the office could be reached: what its person wanted. Anything
    // else means they are still being read, after they were told it would end.
    if (!("why" in answer) && answer.code === OVER_ALREADY) return state.held ? { text: "" } : { text: why, failed: true };
    o.sessions.ending(session, server, multiplayer, false);
    return state.held ? { text: heldEndRefusedText(why, source), failed: true, forPerson: true } : { text: why, failed: true };
  };

  return {
    async end(end) {
      o.sessions.ending(end.session, end.server, end.multiplayer, true);
      const state = { held: false, kept: false };
      const told = await o.outbox.send(WHAT, end.session, attempt(end, state), { about: { multiplayer: end.multiplayer } });
      if (!state.held) return told;
      return state.kept ? { text: ENDS_ONCE_REACHED, held: true } : { text: END_NOT_KEPT, failed: true };
    },
    async resume() {
      for (const file of [o.file, othersFile(o.file)]) await load(file).catch((err: Error) => o.log(`couldn't read ${file}: ${err.message}`));
      for (const end of held.values()) {
        o.sessions.ending(end.session, end.server, end.multiplayer, true);
        o.outbox.resume(WHAT, end.session, attempt(end, { held: true, kept: true }), { multiplayer: end.multiplayer });
      }
    },
  };
}
