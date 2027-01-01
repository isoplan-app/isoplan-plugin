// Joining a multiplayer session in a session its person has open (isoplan-app#530, #490), where nothing
// is opened for them: a Codex one, new and empty, which only what runs in it can tell (codex/join). The
// accept names the session, and the office answers it on this computer's own link with all that its start
// would have, or with why not.
//
// - What makes a colleague's session different holds from this computer's record (colleague-sessions.ts),
//   so the session is on it before anyone hears that it joined; one that can't be written down doesn't join.
// - An accept that went out stands: the office may have taken it, so it is sent again on that office's
//   next connection until it is answered, and the office answers the same one again as it did the first
//   time. Whoever asked waits for that however long it takes, or stops waiting. The same goes for one that
//   an app before this one may have sent, which stopped before it was answered.
// - Only an office that said on this connection that it takes one is sent it: an older one would close it.

import { randomUUID } from "node:crypto";
import { PROTOCOL_VERSION, type MultiplayerInvitationAnswerMessage, type MultiplayerInvitationsMessage, type MultiplayerJoinedMessage } from "@isoplan/protocol";
import { sessionId, type Source } from "@isoplan/protocol/session-id";
import type { Told } from "../pipe/pipe.js";
import { INVITATION_UNREACHABLE } from "./answer-text.js";
import type { ColleagueSessions } from "./colleague-sessions.js";
import { onALine } from "./colleague-start.js";
import { onOneLine } from "./names.js";

export const NOT_WRITTEN_DOWN = "Isoplan couldn't write down on this computer that this session only looks at the code, so it didn't join. Ask to be invited again once the disk has room and Isoplan can write to its folder.";

/** The session that joins, by its bare id, as it is connected to the runner. */
export interface JoiningSession {
  source: Source;
  session: string;
  cwd: string;
}

export interface Joins {
  /** Joins `multiplayer` of the office at `server` in this session: `start` is what it joined, or `failed` with why not. `again`: the accept may have gone out before. */
  join(about: { server: string; multiplayer: string; again?: true } & JoiningSession): Promise<Told>;
  /** Whoever asked gave up on it. The office may have taken it, or take it yet, so the session's part in it is ended there. */
  stop(about: { server: string; multiplayer: string } & JoiningSession): void;
  /** The office's invitations came: on a new connection, what it hasn't answered is sent again. */
  linked(server: string, message: Pick<MultiplayerInvitationsMessage, "joinsFromSession">): void;
  /** The runner's link to it closed. */
  unlinked(server: string): void;
  /** Its answer to an accept. */
  joined(server: string, message: MultiplayerJoinedMessage): void;
}

export interface JoinsOptions {
  send(server: string, message: MultiplayerInvitationAnswerMessage): boolean;
  colleagues: Pick<ColleagueSessions, "add" | "tell">;
  /** What the session's lines go to, or null. */
  hooked(session: string): Parameters<ColleagueSessions["tell"]>[1];
  /** Ends the session's part in one that couldn't be written down, or, with `joining`, that was given up on. */
  end(end: { server: string; multiplayer: string; key: string; joining?: true } & JoiningSession): unknown;
  log(text: string): void;
  now?: () => number;
}

interface Join {
  about: Parameters<Joins["join"]>[0];
  /** Sent on the connection that is open now. */
  isSent: boolean;
  told: Promise<Told>;
  settle(told: Told): void;
}

export function createJoins(o: JoinsOptions): Joins {
  const now = o.now ?? Date.now;
  const taking = new Set<string>();
  const joins = new Map<string, Join>();
  const stopped = new Map<string, Parameters<Joins["stop"]>[0]>();
  const keyOf = (server: string, multiplayer: string, session: string) => `${server}\n${multiplayer}\n${session}`;
  const unreachable = (): Told => ({ text: INVITATION_UNREACHABLE, failed: true });

  const isAbout = ({ server, multiplayer, source, session }: Parameters<Joins["stop"]>[0], at: string, message: MultiplayerJoinedMessage) => server === at && multiplayer === message.multiplayer && sessionId(source, session) === message.session;
  const endStopped = ({ server, multiplayer, source, session, cwd }: Parameters<Joins["stop"]>[0]) => void o.end({ source, session, cwd, server, multiplayer, key: randomUUID(), joining: true });

  function send(join: Join): boolean {
    const { server, multiplayer, source, session } = join.about;
    join.isSent = o.send(server, { type: "multiplayer-invitation-answer", v: PROTOCOL_VERSION, multiplayer, answer: "accept", session: sessionId(source, session) });
    return join.isSent;
  }

  async function answered({ about, settle }: Join, { start, problem }: MultiplayerJoinedMessage): Promise<void> {
    const { server, multiplayer, source, session, cwd } = about;
    if (!start) return settle({ text: onOneLine(problem ?? "") || unreachable().text, failed: true });
    try {
      await o.colleagues.add({ session, server, owner: onALine(start.owner) || "someone", at: new Date(now()).toISOString() });
    } catch (err) {
      o.log(`session ${session} didn't join ${multiplayer}: it couldn't be written down as a colleague's: ${(err as Error).message}`);
      o.end({ source, session, cwd, server, multiplayer, key: randomUUID() });
      return settle({ text: NOT_WRITTEN_DOWN, failed: true });
    }
    o.colleagues.tell(session, o.hooked(session));
    settle({ text: "", start });
  }

  return {
    async join(about) {
      const key = keyOf(about.server, about.multiplayer, about.session);
      const same = joins.get(key);
      if (same) return same.told;
      if (!taking.has(about.server) && !about.again) return unreachable();
      let settle!: Join["settle"];
      const told = new Promise<Told>((resolve) => (settle = resolve));
      const join: Join = { about, isSent: false, told, settle };
      if (!(taking.has(about.server) && send(join)) && !about.again) return unreachable();
      joins.set(key, join);
      return told;
    },
    stop(about) {
      const key = keyOf(about.server, about.multiplayer, about.session);
      joins.get(key)?.settle(unreachable());
      joins.delete(key);
      stopped.set(key, about);
      endStopped(about);
    },
    linked(server, { joinsFromSession }) {
      if (joinsFromSession) taking.add(server);
      else taking.delete(server);
      for (const [key, join] of joins) {
        if (join.about.server !== server || join.isSent) continue;
        if (joinsFromSession) send(join);
        else {
          joins.delete(key);
          join.settle(unreachable());
        }
      }
    },
    unlinked(server) {
      taking.delete(server);
      for (const join of joins.values()) if (join.about.server === server) join.isSent = false;
    },
    joined(server, message) {
      const [key, join] = [...joins].find(([, { about }]) => isAbout(about, server, message)) ?? [];
      const givenUp = [...stopped.values()].find((about) => isAbout(about, server, message));
      // Its end may have come to the office before the accept did.
      if (!join && givenUp && message.start) return endStopped(givenUp);
      if (!join) return o.log(`${server} answered an accept of ${message.multiplayer} that nobody here waits for`);
      joins.delete(key!);
      void answered(join, message);
    },
  };
}
