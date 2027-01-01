// Conflicts between two agents, in the sessions of this computer (isoplan-app#490): the app's side of each, for
// every coding agent Isoplan is in. The data layer hands it what it read of a session and what an office
// says to it; the agent's tool asks it; and it says what there is to show (lines.ts) to whoever shows it.
//
//   later side        compare-with-other.ts   the note waits while the two are compared
//   earlier side      answer-check.ts         also for a session whose window is closed
//   either            told.ts                 how the conflict stands: a proposal, an agree, its end
//                     agree.ts                what the agent says with agree_on_conflict
//                     agreed-lines.ts         whether the file has the agreed lines
//                     compare-agreed.ts       and whether the rest of the two files fits together too
//                     as-compared.ts          whether a file has changed since it was compared
//
// WHAT IS KEPT is in memory, but for what each open conflict is sealed with, and what the agent said that no
// office has answered yet: those two are on this computer's disk until they aren't needed (kept-conflicts.ts). An
// app that starts again is told by the office how each conflict stands, once anything was proposed; before
// that its agent's tool says that nothing is open, and all is as it was before two changes could be compared.
// Its connection may be there before it has read the session, so what an office says waits for the first pass:
// until then this app knows of no file that the session edited.

import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ConflictMessage } from "@isoplan/protocol";
import type { Told } from "../pipe/pipe.js";
import { agree, lost, sayAgain, sendUnsent } from "./agree.js";
import { answerCheck } from "./answer-check.js";
import { createAsCompared } from "./as-compared.js";
import type { BeingSettled } from "./being-settled.js";
import { compareAgreed } from "./compare-agreed.js";
import { compareWithOther } from "./compare-with-other.js";
import { createConflictKeys } from "./conflict-keys.js";
import type { SessionPass } from "./edited-here.js";
import type { ConflictsHere, SessionConflicts } from "./here.js";
import type { ConflictsLine } from "./lines.js";
import type { ConflictsTaken, SendToOffice } from "./messages.js";
import { createOffice, type Office } from "./office.js";
import { createOpenConflicts, isUnderWay } from "./open-conflicts.js";
import type { ConflictRequest } from "./request.js";
import { createTelling } from "./telling.js";
import { toldOf, wasShown } from "./told.js";
import { saidIn } from "./tool-arguments.js";
import { unsentBefore } from "./unsent.js";

/** One session's, while its app reports it. */
export interface ConflictsOfSession {
  /** Each pass over the session, before its facts are sent. Whether they say `agreesOnConflicts`: a repo of its has what two clones need to seal with. */
  pass(pass: SessionPass): Promise<boolean>;
  /** The office's connection said that it takes these messages. */
  connected(server: string, send: SendToOffice): void;
  took(server: string, message: ConflictsTaken): void;
  /** Its connection dropped. */
  disconnected(server: string): void;
  /** The office says nothing more of its conflicts, and hears nothing: it doesn't take the repo any more, say. */
  letGo(server: string): void;
  /** The session isn't reported any more: its window closed, say. */
  ended(): void;
}

export interface ConflictsInSessions {
  /** `session`: its id as an office has it. `tell`: shows the agent and the person what there is, the office's own note among it. */
  forSession(session: string, tell: (line: ConflictsLine | ConflictMessage) => void): ConflictsOfSession;
  /** What an office asks this computer about a session whose window is closed. */
  closed(server: string, message: ConflictsTaken, send: SendToOffice): void;
  /** What the session's agent asks, or whoever shows it the lines says. */
  ask(session: string, request: ConflictRequest): Promise<Told>;
  /** What the session's agent settles with agree_on_conflict, not with conflict_resolved. */
  openFiles(session: string): BeingSettled[];
}

interface SessionHere extends SessionConflicts {
  offices: Map<string, Office>;
  /** Shows what there is; whose it is while the session is reported. */
  tell?: unknown;
  /** What came before the first pass over the session; null once that was. */
  unread: { office: Office; message: ConflictsTaken }[] | null;
}

/** How soon a folder whose repo had no secret is looked at again: it may get its first commit, or a shallow clone the rest. */
const LOOK_AGAIN_MS = 5 * 60 * 1000;

const NOT_ASKED: Told = { text: "Nothing was sent: Isoplan doesn't report this session. Go on with your work.", failed: true };

export function createConflictsInSessions(given: Omit<ConflictsHere, "keys">): ConflictsInSessions {
  const here: ConflictsHere = { ...given, keys: createConflictKeys(given.kept) };
  const sessions = new Map<string, SessionHere>();
  /** The sessions that said they take part: they go on saying so. */
  const taking = new Set<string>();
  /** The folders whose repo has none, by when that was found. */
  const without = new Map<string, number>();
  const hasSecret = async (file: string) => {
    const folder = path.dirname(file);
    if (Date.now() - (without.get(folder) ?? -Infinity) < LOOK_AGAIN_MS) return false;
    const has = !!(await here.comparisons.secretOf(file).catch(() => null));
    if (has) without.delete(folder);
    else without.set(folder, Date.now());
    return has;
  };

  const sessionOf = (session: string) => {
    const known = sessions.get(session);
    if (known) return known;
    const telling = createTelling({ whoHears: (agent) => here.edited.whoHears(session, agent), forLead: here.notes.forLead });
    const offices = new Map<string, Office>();
    const mine: SessionHere = { session, open: createOpenConflicts(), compared: createAsCompared(), telling, offices, isConnected: (server) => !!offices.get(server)?.isConnected(), unread: [] };
    sessions.set(session, mine);
    unsentBefore(here, mine);
    return mine;
  };
  const officeOf = ({ offices }: { offices: Map<string, Office> }, server: string) => {
    const office = offices.get(server) ?? createOffice(server);
    offices.set(server, office);
    return office;
  };
  const failed = (what: string) => (err: unknown) => here.log(`conflicts: ${what} failed: ${String((err as Error)?.message ?? err)}`);

  function took(session: string, office: Office, message: ConflictsTaken): void {
    const mine = sessionOf(session);
    if (message.type === "conflict") return void compareWithOther(here, mine, office, message).catch(failed("a comparison"));
    if (message.type === "conflict-check") return void answerCheck(here, mine, office, message).catch(failed("answering a comparison"));
    if (message.type === "conflict-compare") return void compareAgreed(here, mine, office, message).catch(failed("a comparison of what was agreed"));
    if (message.type === "conflict-told") return void mine.open.inTurn(message.conflict.id, () => toldOf(here, mine, office, message.conflict, { shownBefore: !!message.shownBefore })).catch(failed("what an office told"));
    if (!office.answered(message)) here.log(`conflict ${message.id}: an answer nothing waits for`);
  }

  return {
    forSession(session, tell) {
      const mine = sessionOf(session);
      mine.telling.to(tell);
      mine.tell = tell;
      return {
        async pass(pass) {
          here.edited.pass(session, pass);
          mine.telling.agentsChanged();
          for (const { office, message } of mine.unread?.splice(0) ?? []) took(session, office, message);
          mine.unread = null;
          mine.compared.look((id) => isUnderWay(mine.open.get(id)), ({ server, id }) => !!mine.offices.get(server)?.send({ type: "conflict-changed", v: 1, id, session }));
          if (taking.has(session)) return true;
          const files = [here.edited.aFileOf(session), ...[...pass.edited.values()].map(({ path }) => path)];
          for (const file of files) {
            if (!file || !(await hasSecret(file))) continue;
            taking.add(session);
            return true;
          }
          return false;
        },
        connected(server, send) {
          const office = officeOf(mine, server);
          office.connected(send);
          // The office takes part, so the agent may need its tool.
          mine.telling.open(mine.open.files());
          for (const conflict of mine.open.all()) if (conflict.server === server) void sayAgain(here, mine, office, conflict).catch(failed("saying it again"));
          sendUnsent(here, mine, office);
        },
        took(server, message) {
          const office = officeOf(mine, server);
          if (mine.unread) mine.unread.push({ office, message });
          else took(session, office, message);
        },
        disconnected(server) {
          // The connection of a report that another has taken over from.
          if (mine.tell === tell) mine.offices.get(server)?.disconnected();
        },
        letGo(server) {
          const office = mine.offices.get(server);
          for (const conflict of office ? mine.open.all() : []) {
            if (conflict.server !== server) continue;
            // What it had to say of one that was being compared goes to the agent as it always did.
            mine.telling.unheld(conflict);
            lost(here, mine, office!, conflict);
          }
          for (const kept of here.kept.of(session)) if (kept.server === server) here.keys.forget(kept);
        },
        ended() {
          // Another has it already: a hooks module that started over is reported afresh while this report still ends.
          if (mine.tell !== tell) return;
          mine.tell = undefined;
          mine.telling.to(null);
          for (const office of mine.offices.values()) office.gone();
          here.edited.closed(session);
        },
      };
    },

    closed(server, message, send) {
      const session = message.type === "conflict-told" ? message.conflict.session : message.type === "conflict-check" ? message.session : null;
      if (session === null) return here.log(`conflicts: a ${message.type} for no session came to this computer`);
      // This app started after the session was read: it knows of none of its files, so it can do nothing here. The
      // session's window may be open, with its own connection still to come: the office tells it again there.
      const known = sessions.get(session);
      if (message.type === "conflict-told" && (!known || known.unread)) return void send({ type: "conflict-told-shown", v: 1, id: message.conflict.id, session, revision: message.conflict.revision });
      const office = createOffice(server);
      office.connected(send);
      took(session, office, message);
    },

    async ask(session, request) {
      const mine = sessions.get(session);
      if (!mine) return NOT_ASKED;
      if (request.do === "shown") {
        const { server, id, revision } = request;
        mine.telling.shown(request);
        const [office, conflict] = [mine.offices.get(server), mine.open.get(id)];
        const hasEnded = !!conflict && !isUnderWay(conflict) && revision === conflict.revision;
        if (revision && office) wasShown(here, mine, office, { id, revision, hasEnded });
        return { text: "" };
      }
      const said = saidIn(request.said);
      if ("problem" in said) return { text: said.problem, failed: true };
      return agree(here, mine, (server) => mine.offices.get(server) ?? null, { key: request.key || randomUUID(), said: said.said });
    },

    openFiles: (session) => sessions.get(session)?.open.files() ?? [],
  };
}
