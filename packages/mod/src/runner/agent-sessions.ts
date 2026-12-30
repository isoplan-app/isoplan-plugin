// The sessions of a coding agent whose hooks tell the runner of it (isoplan-app#489), put together:
// what is known of each (data-layer/agent-events), which are reported (hook-fed-reporting.ts), the
// notes that wait for their agents (agent-notes.ts), and each one's connection, which gets the
// office's other lines for the session's footer.
//
// A session's report outlives its connection, since its agent's MCP server starts again under it: a
// new connection is given each office's last status line, which the report won't say again. One that
// isn't reported yet is told of the offices from here (offices-before-first-prompt.ts).

import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";
import { endText } from "../ask/text.js";
import { rejectionWords } from "../band/handover-rows.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import type { AgentSessions } from "../data-layer/agent-events/sessions.js";
import { officesOf, type Config } from "../data-layer/config.js";
import { machineHomeIo } from "../data-layer/home.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { lockFreshMs, reportSession, sessionLog, type ReportSessionOptions } from "../data-layer/report-session.js";
import type { ConflictRequest } from "../conflicts/request.js";
import { conflictNoteText } from "../hooks/conflict-notice.js";
import type { DataLayerLine, HandoverRejectedLine, StatusLine } from "../lines.js";
import type { AboutAgentSession, AgentAnswerToGive, PipeAgentFooter, PipeAgentWindow, Told } from "../pipe/pipe.js";
import type { Hooked } from "../pipe/server.js";
import { GOES_ON_PROMPT, THE_REST_PROMPT } from "../texts-that-fit.js";
import { reportedAs, type ColleagueSessions } from "../multiplayer/colleague-sessions.js";
import type { Forks } from "../multiplayer/forks.js";
import type { SessionsMultiplayer } from "../multiplayer/in-sessions.js";
import type { OfficeOfSession } from "../multiplayer/office-of-session.js";
import type { AskedInSession, MultiplayerRequest } from "../multiplayer/request.js";
import { isHeld, lockPath } from "../wake/lock.js";
import { createAgentNotes, type AgentNotesOptions, type NoteToAdd } from "./agent-notes.js";
import { createClosedWindows, type AgentWindow } from "./closed-windows.js";
import { settledBySubagent } from "./conflict-settled-by-subagent.js";
import { createConflictsInCodex, type ConflictsInCodexOptions } from "./conflicts-in-codex.js";
import { watchHookFedSessions } from "./hook-fed-reporting.js";
import { createLeftForAnother } from "./left-for-another.js";
import { createColleaguesInCodex } from "./multiplayer/colleagues-in-codex.js";
import { createLeftBehind } from "./multiplayer/left-behind.js";
import { createOwnersInCodex, type OwnersInCodexOptions } from "./multiplayer/owners-in-codex.js";
import { createSaidToSession, type SaidToSession } from "./multiplayer/said-to-session.js";
import { createOfficesBeforeFirstPrompt } from "./offices-before-first-prompt.js";
import type { PairLinks } from "./pair-links.js";
import { fill } from "./prompts.js";
import type { Reporting } from "./reporting.js";
import { errorText, type Pattern } from "./scan.js";

// The office's own words in a note, cut as they are for Claude Code (hooks/register.ts).
const NOTE_MAX = 1000;
/** What follows each conflict note, as prompts/conflict.md does for Claude Code: here Isoplan's check_conflict tool runs git (handoff/check-conflict.ts), since the agent's own shell may not reach the remote or write to the repo. */
export const CONFLICT_CHECK_PROMPT = "prompts/conflict-check-tool.md";
/** The longest a question about a session waits for others to be known to have ended. The one who asks takes Isoplan's app to be busy after four seconds (codex/main.ts). */
const SETTLE_MS = 2500;
/** How the agent is told of a conflict note where the person sees it, with {{file}} filled in. */
export const CONFLICT_LINE_PROMPT = "prompts/conflict-line.md";
/** How it is told that a question to the earlier session has a late reply. */
export const LATE_REPLY_LINE_PROMPT = "prompts/late-reply-line.md";
/** What it is told when it comes to look and no note is left. */
export const NOTHING_LEFT_PROMPT = "prompts/note-nothing-left.md";

export interface AgentSessionsHereOptions {
  source: Exclude<Source, "claude-code">;
  /** Loaded already, so a session that connects at once has what was known of it. */
  sessions: AgentSessions;
  claudeDir: string;
  /** The folder with config.json and prompts/. */
  appDir: string;
  config: () => Promise<Config>;
  /** The session's connection to the runner's pipe, whichever agent's it is, or null. */
  hooked: (session: string) => Hooked | null;
  officeTakes: (server: string, source: Source) => boolean | null;
  isOfficeAway: (server: string) => boolean;
  /** The runner's link to it opens once this computer is paired with it (sources-offices-take.ts). */
  isOfficeUnpaired: (server: string) => boolean;
  /** This computer is paired with it again. */
  onPaired: (server: string) => void;
  /** The agent's windows open on this computer now; null when the system wouldn't say. */
  windows: () => Promise<AgentWindow[] | null>;
  /** Queues a line as the session's next prompt; false when it couldn't be. */
  queue: (session: string, line: string) => Promise<boolean>;
  /** The most the agent keeps whole of what comes with a tool call's answer and with a prompt's. */
  noteMaxBytes: AgentNotesOptions["maxBytes"];
  /** Tells an office that the session's agent has the reply to its question (ask/machine.ts). */
  replyRead: (read: { session: string; cwd: string; server: string; question: string }) => Promise<unknown>;
  shared: ReportSessionOptions["shared"];
  pairLinks: PairLinks;
  titled: (session: string, title: string) => void;
  patterns: () => Promise<Pattern[] | null>;
  /** Conflicts between its sessions' agents and others (src/conflicts). */
  conflicts: ConflictsInCodexOptions["conflicts"];
  /** The multiplayer sessions its sessions are in, and whose words each holds: what may be sent of it follows from this computer's own records (src/multiplayer). */
  multiplayer: {
    sessions: Pick<SessionsMultiplayer, "forSession" | "shown" | "isEnding" | "heardTaken">;
    colleagues: Pick<ColleagueSessions, "get" | "tell">;
    office: Pick<OfficeOfSession, "wordsOnlyFor">;
    forks: Forks;
    /** Sends an office something as a session's agent (multiplayer/send.ts). */
    request: (request: AskedInSession) => Promise<Told>;
    /** What is said in a session, and who began a turn in it, as the agent itself has it. */
    said: Pick<OwnersInCodexOptions, "newestTurns" | "beganBy">;
  };
  log: (text: string) => void;
  report?: typeof reportSession;
}

export interface AgentSessionsHere {
  reporting: Reporting;
  /** Whether a session is this agent's. */
  has(session: string): boolean;
  /** One event of its hooks, and what goes back into the agent with it. */
  event(event: AgentEvent): Promise<AgentAnswerToGive>;
  /** What the agent shows at a session's footer. */
  footer(read: Omit<PipeAgentFooter, "type" | "v" | "token">): Promise<AgentAnswerToGive>;
  /** A session was asked whether it is open on a screen, and is. */
  windowOpen(open: Omit<PipeAgentWindow, "type" | "v" | "token">): Promise<AgentAnswerToGive>;
  /** The notes that wait for an agent of a session, for the tool it asks for them with. */
  notesFor(session: string, thread: string): Promise<AgentAnswerToGive>;
  /** A note for the session's agent, the one the person talks to, and who hears that the agent has it (agent-notes.ts `add`): from what else of Isoplan's has something for it, such as its multiplayer session. */
  note(session: string, note: NoteToAdd, had?: () => void): Promise<void>;
  /** Takes back those with a key `isIt` says yes to (agent-notes.ts `drop`). */
  dropNotes(session: string, isIt: (key: string) => boolean): Promise<void>;
  /** A handover of the session's person's was rejected, and this session is the one that is told (session-sharing.ts): its agent is too. */
  rejected(session: string, rejection: HandoverRejectedLine): void;
  /** What the session's agent or its person asked about a multiplayer session, and what came of it. */
  askedMultiplayer(session: string, request: MultiplayerRequest, told: Told): void;
  /** What the session's agent says about a conflict with another, or that a line about one was shown there: what the agent is told. */
  conflicts(session: string, request: ConflictRequest): Promise<Told>;
  /** Sends a session a line that isn't its report's, of something that waited here for an office; null while it isn't connected. */
  telling(session: string): { send(line: DataLayerLine): void } | null;
  /** What is known of a session, for the tools its agent hands over with. */
  about(session: string): Promise<AboutAgentSession>;
  /** Settles once the sessions whose person closed or left them just now count as working in their folders no more, or that takes too long. */
  settled(): Promise<void>;
  /** A session's connection changed or went. Returns whether the session is this agent's. */
  rehooked(session: string): boolean;
}

export function createAgentSessionsHere(o: AgentSessionsHereOptions): AgentSessionsHere {
  const { source, sessions, config, log, report = reportSession } = o;
  const { colleagues, forks } = o.multiplayer;
  // Every one that connected, since one that did nothing yet is known by that alone.
  const connected = new Set<string>();
  /** Those reported now, and whether each is as one that can take part in a multiplayer session. */
  const takesPart = new Map<string, boolean>();
  const statuses = new Map<string, Map<string, StatusLine>>();
  const ofMultiplayer = new Map<string, SaidToSession>();
  const connection = (session: string): Hooked | null => {
    const hooked = o.hooked(session);
    return hooked?.source === source ? hooked : null;
  };
  const prompt = async (file: string) => (await fs.readFile(path.join(o.appDir, file), "utf8")).trim();

  const notes = createAgentNotes({
    sessions,
    config,
    queue: o.queue,
    nothingLeft: () => prompt(NOTHING_LEFT_PROMPT),
    parts: async () => {
      // A note is given all the same.
      const words = (file: string) => prompt(file).catch((err: Error) => (log(`${file} couldn't be read: ${err.message}`), ""));
      return { goesOn: await words(GOES_ON_PROMPT), rest: await words(THE_REST_PROMPT) };
    },
    maxBytes: o.noteMaxBytes,
  });
  const replyRead = (session: string, server: string, question: string) => {
    const cwd = sessions.state(session)?.folder ?? connection(session)?.cwd ?? "";
    // The office says the reply again to the session's next link, and is told then.
    void o.replyRead({ session, cwd, server, question }).catch((err: Error) => log(`${server} couldn't be told that the reply to ${question} was read: ${err.message}`));
  };

  const wake = (session: string, seenAt: number) => void notes.wake(session, seenAt).catch((err: Error) => log(`couldn't wake session ${session}: ${err.message}`));
  /** A session whose footer is drawn says by that that it is on a screen; any other is asked, once there is something to start its agent for. */
  const askIfOpen = (session: string) => {
    if (sessions.footerAt(session) !== null || !sessions.notes(session).waiting.length) return;
    void notes
      .isToWake(session)
      .then((isToWake) => isToWake && connection(session)?.send({ type: "is-window-open" }))
      .catch((err: Error) => log(`couldn't ask whether session ${session} is open: ${err.message}`));
  };

  const note = async (session: string, about: NoteToAdd, had?: () => void, agent = session) => {
    await notes.add(session, agent, about, had);
    askIfOpen(session);
  };

  const owners = createOwnersInCodex({
    sessions,
    multiplayer: o.multiplayer.sessions,
    note: (session, about, had) => note(session, about, had),
    dropNotes: notes.drop,
    request: (session, request) => o.multiplayer.request({ session, cwd: sessions.state(session)?.folder ?? connection(session)?.cwd ?? "", request }),
    ...o.multiplayer.said,
    prompt,
    log,
  });

  const colleaguesAgents = createColleaguesInCodex({ sessions, multiplayer: o.multiplayer.sessions, note: (session, about, had) => note(session, about, had), dropNotes: notes.drop, prompt, log });
  const leftForAnother = createLeftForAnother();
  const leftBehind = createLeftBehind<Config>({ open: owners.open, invitationWaiting: owners.invitationWaiting, tookPlaceOf: leftForAnother.tookPlaceOf, send: (session, line) => (connection(session)?.multiplayer ? connection(session)!.send(line) : undefined) });

  const conflicts = createConflictsInCodex({
    conflicts: o.conflicts,
    note: (session, agent, about, had) => note(session, about, had, agent),
    dropNotes: notes.drop,
    async officesNote({ file, text }) {
      const instructions = await prompt(CONFLICT_CHECK_PROMPT).catch((err: Error) => (log(`${CONFLICT_CHECK_PROMPT} couldn't be read: ${err.message}`), undefined));
      return { line: fill(await prompt(CONFLICT_LINE_PROMPT), { file: path.posix.basename(file.replaceAll("\\", "/")) }), text: conflictNoteText(text, instructions, NOTE_MAX) };
    },
    send: (session, line) => connection(session)?.send(line),
    log,
  });

  // An expert's replies and a lead's are for Claude Code alone.
  const replied = async (session: string, line: Extract<DataLayerLine, { type: "asked" }>) => {
    if (line.expert || line.lead || !line.server || (line.state !== "answered" && line.state !== "dropped")) return;
    const { question, server } = line;
    await note(session, { line: await prompt(LATE_REPLY_LINE_PROMPT), text: endText(line, true), key: `reply:${question}`, holds: false }, () => replyRead(session, server, question));
  };

  const closedWindows = createClosedWindows({ list: o.windows });
  const reporting = watchHookFedSessions({
    sessions,
    isHeld: async (session) => isHeld(lockPath(o.claudeDir, session), Date.now(), undefined, { freshMs: lockFreshMs(await config()) }),
    gone(session, times) {
      if (closedWindows.isClosed(session, times)) return "its window was closed";
      return leftForAnother.isLeft(session, times) ? "its person went on to another session in its window" : null;
    },
    mayBeOpen: closedWindows.mayBeOpen,
    connection,
    config,
    patterns: o.patterns,
    log,
    async report({ sessionId, cwd, closed }) {
      const own = sessionLog(o.claudeDir, sessionId);
      own.say(`Isoplan reports this ${source} session, in ${cwd}`);
      const last = new Map<string, StatusLine>();
      statuses.set(sessionId, last);
      const send = (line: DataLayerLine) => connection(sessionId)?.send(line);
      const opened = colleagues.get(sessionId);
      const said = createSaidToSession();
      const toldOfMultiplayer = (line: DataLayerLine) => {
        said.took(line);
        owners.took(sessionId, line);
        colleaguesAgents.took(sessionId, line);
        // The conversation is for the agent alone, and goes to it as notes.
        if (line.type !== "multiplayer-heard") send(line);
      };
      const multiplayer = connection(sessionId)?.multiplayer ? o.multiplayer.sessions.forSession(sessionId, toldOfMultiplayer, source) : undefined;
      if (multiplayer) ofMultiplayer.set(sessionId, said);
      takesPart.set(sessionId, multiplayer !== undefined);
      // A colleague's session changes nothing, so it has no conflict with anyone.
      const ofConflicts = connection(sessionId)?.agreesOnConflicts && !opened ? conflicts.forSession(sessionId) : undefined;
      const read: AgentSessions["read"] = async (input) => {
        const facts = await sessions.read(input);
        const conversation = multiplayer && owners.passed(sessionId, input.config);
        leftBehind.look(sessionId, input.config);
        return conversation ? { ...facts, conversation } : facts;
      };
      try {
        return await report({
          sessionId,
          cwd,
          by: "hooks",
          appDir: o.appDir,
          env: connection(sessionId)?.env,
          source: { source, read, officeTakes: (server) => o.officeTakes(server, source), isOfficeAway: o.isOfficeAway, isOfficeUnpaired: o.isOfficeUnpaired, onPaired: o.onPaired, isOnScreen: () => sessions.footerAt(sessionId) !== null },
          // Its connection says that the agent has the plugin on.
          isOff: async () => false,
          emit(line) {
            own.emit(line);
            const kept = line.type === "conflict" ? conflicts.noted(sessionId, line) : line.type === "asked" ? replied(sessionId, line) : null;
            if (kept) return void kept.catch((err: Error) => own.say(`a note from the office couldn't be kept for the agent: ${err.message}`));
            if (line.type === "status") {
              last.set(line.server, line);
              owners.took(sessionId, line);
            }
            send(line);
            o.pairLinks.sent(sessionId, line, send);
          },
          closed,
          shared: o.shared,
          titled: (title) => o.titled(sessionId, title),
          multiplayer,
          conflicts: ofConflicts,
          ...(opened && { colleague: reportedAs(opened) }),
          async copied() {
            const copy = await forks.copied(sessionId);
            if (copy) colleagues.tell(sessionId, connection(sessionId));
            return copy && reportedAs(copy);
          },
          wordsOnlyFor: () => o.multiplayer.office.wordsOnlyFor(sessionId),
        });
      } catch (err) {
        own.say(`stopping: something went wrong: ${errorText(err, await o.patterns().catch(() => null))}`);
        throw err;
      } finally {
        o.pairLinks.ended(sessionId, send);
        multiplayer?.ended();
        ofConflicts?.ended();
        takesPart.delete(sessionId);
        if (statuses.get(sessionId) === last) statuses.delete(sessionId);
        if (ofMultiplayer.get(sessionId) === said) ofMultiplayer.delete(sessionId);
        await own.flushed();
      }
    },
  });
  sessions.onChange(reporting.rehook);

  const tellOffices = async (session: string, to: Hooked) => {
    const { shared } = o;
    if (!shared) return;
    const said = new Map<string, StatusLine["state"]>();
    const send = (line: DataLayerLine) => void to.send(line);
    const look = createOfficesBeforeFirstPrompt({
      source,
      cwd: to.cwd,
      approved: (office, now) => shared(office, now)?.approved ?? null,
      takes: o.officeTakes,
      isAway: o.isOfficeAway,
      isUnpaired: o.isOfficeUnpaired,
      onPaired: o.onPaired,
      io: ({ workspaceRepos }) => machineHomeIo(workspaceRepos, cachedRemoteNames(o.claudeDir)),
    });
    try {
      for (;;) {
        const now = await config();
        const lines = await look(now);
        // A report that has begun meanwhile says it itself, and later.
        if (connection(session) !== to || statuses.has(session)) return;
        for (const line of lines.filter(({ server, state }) => said.get(server) !== state)) {
          said.set(line.server, line.state);
          send(line);
          o.pairLinks.sent(session, line, send);
        }
        await new Promise<void>((resolve) => void setTimeout(resolve, now.runnerRetrySeconds * 1000).unref());
      }
    } finally {
      o.pairLinks.ended(session, send);
    }
  };
  const has = (session: string) => connected.has(session) || sessions.state(session) !== null;

  async function settled(): Promise<void> {
    const until = Date.now() + SETTLE_MS;
    const pause = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());
    for (;;) {
      const times = await config();
      const left = Math.max(closedWindows.undecidedFor(times), leftForAnother.undecidedFor(times));
      if (!left || Date.now() + left > until) break;
      await pause(left);
    }
    await Promise.race([reporting.settled(), pause(Math.max(0, until - Date.now()))]);
  }

  return {
    reporting,
    has,
    async event(event) {
      const settled = settledBySubagent(event, conflicts.openFiles(event.session));
      if (settled) connection(event.session)?.send({ type: "conflict-settled", report: settled });
      if (event.event === "SessionStart" && event.thread === event.session) leftForAnother.began(event.session, event.data.source);
      const answer = await notes.answer(event);
      await sessions.take(event, { goesOn: answer.hold !== undefined });
      owners.heard(event);
      leftBehind.heard(event);
      if (event.forkedFrom) {
        // Before its agent does anything: it goes on once this is answered.
        await forks.began(event.session);
        colleagues.tell(event.session, connection(event.session));
      }
      askIfOpen(event.session);
      if (!answer.hold) return answer;
      return {
        ...answer,
        async shown(written) {
          await answer.shown?.(written);
          // Not told to go on, so it has ended.
          if (!written) await sessions.take(event);
        },
      };
    },
    async footer({ session, name, contextWindow, used, ready, promptAt, parent, at }) {
      const readAt = Math.min(at, Date.now());
      const times = await config();
      closedWindows.read(session, readAt, times, { isUsed: used, parent });
      leftForAnother.read(session, readAt, times);
      await sessions.footer(session, { name, contextWindow, used, ready, promptAt, at: readAt });
      if (sessions.notes(session).waiting.length) wake(session, sessions.footerAt(session)!);
      return {};
    },
    async windowOpen({ session, at }) {
      wake(session, Math.min(at, Date.now()));
      return {};
    },
    notesFor: notes.take,
    note: (session, about, had) => note(session, about, had),
    dropNotes: notes.drop,
    rejected(session, rejection) {
      const said = `Isoplan: ${rejectionWords(rejection)}${rejection.reason ? "" : "."}`;
      // All of it is for their person too, who is shown it in the footer. As in Claude Code, the agent isn't started for it.
      void notes.add(session, session, { line: said, text: said, key: `rejection:${rejection.id}`, starts: false }).catch((err: Error) => log(`a rejected handover couldn't be kept for the agent of session ${session}: ${err.message}`));
    },
    askedMultiplayer(session, request, told) {
      owners.asked(session, request, told);
      colleaguesAgents.asked(session, request, told);
      if (request.do === "give-outcome" && (!told.failed || told.settled) && !told.held) ofMultiplayer.get(session)?.settled(request.point);
    },
    conflicts: conflicts.ask,
    telling(session) {
      const to = connection(session);
      if (!to) return null;
      return {
        send(line) {
          owners.took(session, line);
          colleaguesAgents.took(session, line);
          to.send(line);
        },
      };
    },
    async about(session) {
      // Whether another session works in its folder is looked at next, where it takes a handover.
      await settled();
      const servers = officesOf(await config()).map(({ server }) => server);
      const conflictFiles = conflicts.openFiles(session);
      const mayBeACopy = forks.mayBeACopy(session);
      // Not waited for: it is for the next try, where no report of the session asks it.
      if (mayBeACopy) void forks.copied(session).catch(() => {});
      return {
        folder: sessions.state(session)?.folder ?? null,
        editedFiles: sessions.editedFiles(session),
        hasTurns: sessions.hasTurns(session),
        isNew: sessions.isNew(session),
        officesTake: Object.fromEntries(servers.map((server) => [server, o.officeTakes(server, source)])),
        officesUnpaired: servers.filter(o.isOfficeUnpaired),
        ...(mayBeACopy && { mayBeACopy }),
        ...(conflictFiles.length > 0 && { conflictFiles }),
      };
    },
    settled,
    rehooked(session) {
      const now = connection(session);
      if (now) connected.add(session);
      if (!has(session)) return false;
      // Opened again with a newer plugin while it was still reported: it is again from its next event on, as one that can.
      if (now?.multiplayer && takesPart.get(session) === false) void reporting.end(session, "it can take part in a multiplayer session now, and is reported again as one that can");
      reporting.rehook(session);
      const last = statuses.get(session);
      for (const line of [...(last?.values() ?? []), ...(ofMultiplayer.get(session)?.again() ?? []), ...conflicts.again(session)]) now?.send(line);
      if (now && !last) void tellOffices(session, now).catch((err: Error) => log(`couldn't tell session ${session} which offices take it: ${err.message}`));
      return true;
    },
  };
}
