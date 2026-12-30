// The runner's end of the local pipe (pipe.ts): the worker serves it, and it is how each session's
// hooks module reaches the runner (ADR 0007 step 2).
//
// A client may first say hi with a nonce, answered with its proof (pipe.ts), so it knows this is the
// runner before it sends the token. A message without the worker's token is refused and its
// connection closed. A hooks module's end
// says hello for one session, and from then on that connection is that session's alone: it is sent
// only that session's lines. One connection is registered per session: of two, the one from the
// newer version of the plugin keeps it, and of one version the later window's (`since`); the other
// is told it is `superseded` and closed, as a data layer was when another took its session, and its
// hooks module tries again a minute later. An ask (the ask_earlier_session script) is answered only with the
// token, and only for a session whose hooks module is registered now, as that hooks module's
// session: in its folder, whatever folder the ask names. The token is the worker's alone, not the
// session's, so it is the user's own processes that can ask, and only for a session that is open.
// A question for an expert (the ask_expert script, protocol 0.13.0) is answered the same way, by a
// runner given `askExpert`; one without closes the connection, as for any message it doesn't know.
// An end it answers with counts as shown only once its line has been written to the script
// (runner/expert-questions-asked-here.ts).
// A close (the desktop app's menu) is answered only with the token too: whether the runner closed
// the headless session it names. A wake (#359), sent once a session's agent has ended its turn with a
// message waiting for it, is answered only for a session whose hooks module is registered now: woken
// when the runner drives that session and started a turn with the message; failed with `driven` when
// it drives it but couldn't now, so the hooks module keeps it; failed alone otherwise, so the hooks
// module submits it itself. A wake whose script has gone meanwhile starts nothing. A start of a session
// for a task (the start_session script, isoplan-app#253) is answered as a question for an expert is, by
// a runner given `startSession`, in that session's folder, and so is a report of a task (the report
// tool's script, isoplan-app#360), by a runner given `report`. A call of one of the employee builder's
// tools (its script, isoplan-app#456) is answered the same way, by a runner given `builderTool`; an
// older runner closes the connection, and the script tells the agent to update Isoplan. A hooks
// module's end that asks for its session's notices (isoplan-app#469) is answered by a runner given
// `notices`, whether or not that session is registered yet, since it asks as the session starts; a
// take from the band's Take it, by a runner given `take`, for a session whose hooks module is
// registered now.
//
// A change to an office's settings from the band's settings menu (isoplan-app#513) is taken only
// with the key the runner gave that session's registered hooks module, in a `settings-key` line
// down its own connection as it registered, which nothing else reads; a script the agent runs has
// the worker's token but not that key, so it is refused, and the runner makes the change, by a
// runner given `settingsChange`. A registration that takes the session over gets a key of its own.
//
// An event of another coding agent's hooks (`agent-event`, isoplan-app#489) is taken from any process
// with the token, since a subagent's hooks run in an MCP server of their own, but only for a session
// registered now as that same agent's, by a runner given `agentEvent`. It is no proof that a person
// did anything, as the agent runs commands with the same token: what only a person may do needs, with
// the event, something the agent never sees. What the agent shows at a session's footer
// (`agent-footer`), that a session with no such footer is open on a screen (`agent-window`), its asking
// for the notes that wait for it (`agent-notes`), and what its tools ask about its session
// (`agent-session`), are taken the same way.
// What a session asks about a multiplayer session (its script, isoplan-app#530) is answered by a runner
// given `multiplayer`, in the registered session's folder, and told whether it came with that same key:
// inviting someone, ending it and answering an invitation are the person's, never the agent's.
// What its agent says about a conflict with another (its script, isoplan-app#490), by one given `conflicts`.
//
// `onChange` is called with a session's id whenever its registered connection changes or goes, so
// the runner reports it again with the hooks module it has now (src/runner/reporting.ts).

import { timingSafeEqual } from "node:crypto";
import net, { type Socket } from "node:net";
import { SOURCES, type Source } from "@isoplan/protocol/session-id";
import { agentWords, CLAUDE_CODE_WORDS } from "../agent-words.js";
import { expertText } from "../ask/expert-text.js";
import { isPipeConflict, NOT_CONNECTED, type PipeConflict } from "../conflicts/request.js";
import type { PipeMultiplayer } from "../multiplayer/request.js";
import type { DataLayerLine, NoticesLine, SessionNotice } from "../lines.js";
import { builderToolUnreachableText } from "../builder-tool/text.js";
import { isAgentEventName, isForkedFrom, type AgentEvent } from "../data-layer/agent-events/event.js";
import { unreachableText } from "../lead/text.js";
import { unreachableReportText } from "../task/text.js";
import { newToken, pipeAddress, preparePipe, proofOf, readLines, sessionEnv, writeLine, writePipeInfo, type AboutAgentSession, type AgentAnswerToGive, type ExpertTold, type PipeAgentAnswer, type PipeAgentEvent, type PipeAgentFooter, type PipeAgentNotes, type PipeAgentSession, type PipeAgentWindow, type PipeAsk, type PipeAskExpert, type PipeBuilderTool, type PipeClose, type PipeHello, type PipeAnswer, type PipeHi, type PipeNotices, type PipeReport, type PipeReject, type PipeRemindLater, type PipeSettingsChange, type PipeStartSession, type PipeTake, type PipeWake, type Told, type Woken } from "./pipe.js";

/** A session's registered hooks module, as the runner reports for it. */
export interface Hooked {
  session: string;
  /** The coding agent the session runs in; absent, Claude Code. */
  source?: Source;
  cwd: string;
  since: number;
  messages: boolean;
  endsTurns: boolean;
  /** It gives its agent ask_expert once the server says whom it may ask. */
  experts: boolean;
  /** It shows that a handover its person made was rejected (isoplan-app#469). */
  rejections: boolean;
  /** It can take part in a multiplayer session (isoplan-app#530). */
  multiplayer: boolean;
  /** Its agent can agree with another on the lines both changed (isoplan-app#490). */
  agreesOnConflicts?: boolean;
  root: string;
  version: string;
  /** The variables of the session's own environment it passed on (pipe.ts SESSION_ENV). */
  env: Record<string, string>;
  /** Sends the hooks module one of its session's lines; a `superseded` closes the connection after it. */
  send(line: DataLayerLine): void;
  /** Settles once the connection has gone. */
  closed: Promise<void>;
}

export interface PipeServerOptions {
  claudeDir: string;
  platform?: NodeJS.Platform;
  /** The address to listen on, in place of a new one (pipeAddress). */
  address?: string;
  /** Answers an ask from a session whose hooks module is registered: what the agent is told. */
  ask(request: PipeAsk): Promise<Told>;
  /** Answers a question for an expert from a session whose hooks module is registered: what the agent is told, and for an end, `shown`, called once the write is known. */
  askExpert?(request: PipeAskExpert): Promise<ExpertTold>;
  /** Starts a session for a task from a session whose hooks module is registered (isoplan-app#253): what the agent is told. */
  startSession?(request: PipeStartSession): Promise<Told>;
  /** Sends a task's report from a session whose hooks module is registered (isoplan-app#360): what the agent is told. */
  report?(request: PipeReport): Promise<Told>;
  /** Calls one of the employee builder's tools from a session whose hooks module is registered (isoplan-app#456): what the agent is told. */
  builderTool?(request: PipeBuilderTool): Promise<Told>;
  /** The notices of the session (a bare id) in `cwd`, from what the offices already sent (isoplan-app#469). */
  notices?(session: string, cwd: string): Promise<SessionNotice[]>;
  /** Takes the handover with take code `code` in a session whose hooks module is registered, as Accept on its page does: what the band says. */
  take?(session: string, code: string): Promise<Told>;
  /** Rejects the handover `id` for the session's person, for the band's Reject (isoplan-app#469): what the band says. */
  reject?(id: string): Told;
  /** Hides the waiting handovers `ids` until `until` (ms) in every session, for the band's remind-me-later (isoplan-app#469): what the band says. */
  remindLater?(ids: string[], until: number): Told;
  /** Makes a change to an office's settings for a session whose hooks module holds its key (isoplan-app#513): what the band says. */
  settingsChange?(request: PipeSettingsChange): Promise<Told>;
  /** Takes an event of a registered session's coding agent (isoplan-app#489), and answers with what goes back into it. */
  agentEvent?(event: AgentEvent): Promise<AgentAnswerToGive>;
  /** What the agent shows at a session's footer. */
  agentFooter?(read: Omit<PipeAgentFooter, "type" | "v" | "token">): Promise<AgentAnswerToGive>;
  /** A session whose footer Isoplan doesn't see drawn is open on a screen, as it was asked (IsWindowOpenLine). */
  agentWindow?(open: Omit<PipeAgentWindow, "type" | "v" | "token">): Promise<AgentAnswerToGive>;
  /** The notes that wait for the agent `thread` of `session`. */
  agentNotes?(asked: Omit<PipeAgentNotes, "type" | "v" | "token">): Promise<AgentAnswerToGive>;
  /** What is known of `session`, for the tools its agent hands over with. */
  agentSession?(session: string): Promise<AboutAgentSession>;
  /** Carries out what a session whose hooks module is registered asks about a multiplayer session (isoplan-app#530), `keyed` when it came with that hooks module's key: what the agent or the band is told. */
  multiplayer?(request: PipeMultiplayer, keyed: boolean): Promise<Told>;
  /** Carries out what the agent of a session whose hooks module is registered says about a conflict with another (isoplan-app#490): what it is told. */
  conflicts?(request: PipeConflict): Promise<Told>;
  /** Closes the runner's headless session that status.json names by `close`, and with `remove` removes it too: whether its process has ended. */
  close?(close: string, remove: boolean): Promise<boolean>;
  /** Starts a turn with `text` in the session (its bare id) when the runner drives it, once no turn runs, unless `gone` is aborted first. */
  wake?(session: string, text: string, gone: AbortSignal): Promise<Woken>;
  onChange(session: string): void;
  log(text: string): void;
}

export interface PipeServer {
  address: string;
  /** The session's registered hooks module, or null. */
  hooked(session: string): Hooked | null;
  /** Every registered hooks module. */
  all(): Hooked[];
  close(): Promise<void>;
}

const SESSION = /^[\w-]{1,200}$/;
/** What a session that isn't registered is told, in the words of the agent that asks for it. */
const runnerFor = (request: { source?: Source }) => agentWords(request.source ?? "claude-code").runner;
const cantBeAsked = (request: PipeAsk) => `The earlier session can't be asked from here: this session isn't connected to ${runnerFor(request)}. Carry on without the answer.`;
export const notConnectedYetText = (source: Source) => `This session isn't connected to ${agentWords(source).runner} yet: try again in a moment.`;

/** Of two hooks modules for one session, the one that keeps it: a newer version's, then the later window's. */
export function keeps(a: Pick<Hooked, "version" | "since">, b: Pick<Hooked, "version" | "since">): boolean {
  const order = compareVersions(a.version, b.version);
  return order !== 0 ? order > 0 : a.since >= b.since;
}

function compareVersions(a: string, b: string): number {
  const parts = (v: string) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

const isSource = (source: unknown): source is Source => (SOURCES as readonly unknown[]).includes(source);
/** Claude Code's scripts name no source. */
const isMaybeSource = (source: unknown): source is Source | undefined => source === undefined || isSource(source);

const isHello = (m: Partial<PipeHello>): m is PipeHello =>
  m.type === "hello" && typeof m.session === "string" && SESSION.test(m.session) && isMaybeSource(m.source) && typeof m.cwd === "string" && !!m.cwd && typeof m.since === "number" && typeof m.root === "string" && typeof m.version === "string";

const isNotices = (m: Partial<PipeNotices>): m is PipeNotices => m.type === "notices" && typeof m.session === "string" && SESSION.test(m.session) && typeof m.cwd === "string" && !!m.cwd;

const isTake = (m: Partial<PipeTake>): m is PipeTake => m.type === "take" && isMaybeSource(m.source) && typeof m.session === "string" && SESSION.test(m.session) && typeof m.code === "string" && m.code.length <= 20;

const isReject = (m: Partial<PipeReject>): m is PipeReject => m.type === "reject" && isMaybeSource(m.source) && typeof m.session === "string" && SESSION.test(m.session) && typeof m.id === "string" && m.id.length <= 64;

const isRemindLater = (m: Partial<PipeRemindLater>): m is PipeRemindLater =>
  m.type === "remind-later" && isMaybeSource(m.source) && typeof m.session === "string" && SESSION.test(m.session) && Array.isArray(m.ids) && m.ids.length > 0 && m.ids.length <= 100 && m.ids.every((id) => typeof id === "string" && id.length <= 64) && typeof m.until === "number" && Number.isFinite(m.until);

const isSettingsChange = (m: Partial<PipeSettingsChange>): m is PipeSettingsChange =>
  m.type === "settings-change" && typeof m.session === "string" && SESSION.test(m.session) && typeof m.key === "string" && typeof m.server === "string" && !!m.change && typeof m.change === "object" && typeof m.change.op === "string";

/** What a change without its session's settings key is told in Claude Code: the band's person makes it there. */
export const KEYS_ONLY_TEXT = CLAUDE_CODE_WORDS.settingsByThePersonAlone;

const MULTIPLAYER_DOINGS = new Set(["invite", "write-brief", "send-point", "give-outcome", "point-shown", "end", "answer-invitation", "stop-joining"]);
// What each asks for is checked where it is carried out (multiplayer/send.ts).
const isMultiplayer = (m: { type?: unknown; session?: unknown; cwd?: unknown; request?: { do?: unknown } }): m is PipeMultiplayer =>
  m.type === "multiplayer" && typeof m.session === "string" && SESSION.test(m.session) && typeof m.cwd === "string" && !!m.request && typeof m.request === "object" && MULTIPLAYER_DOINGS.has(m.request.do as string);

const isClose = (m: Partial<PipeClose>): m is PipeClose => m.type === "close" && typeof m.close === "string" && m.close.length <= 300 && (m.remove === undefined || m.remove === true);

const isAsk = (m: Partial<PipeAsk>): m is PipeAsk => m.type === "ask" && isMaybeSource(m.source) && typeof m.session === "string" && typeof m.cwd === "string" && Array.isArray(m.servers) && m.servers.every((s) => typeof s === "string");

const isStartSession = (m: Partial<PipeStartSession>): m is PipeStartSession =>
  m.type === "start-session" &&
  typeof m.session === "string" &&
  typeof m.cwd === "string" &&
  Array.isArray(m.servers) &&
  m.servers.every((s) => typeof s === "string") &&
  typeof m.key === "string" &&
  m.key.length > 0 &&
  m.key.length <= 100 &&
  (m.spec === undefined || typeof m.spec === "string") &&
  (m.task === undefined || typeof m.task === "string") &&
  Array.isArray(m.deps) &&
  m.deps.every((d) => typeof d === "string");

const isReport = (m: Partial<PipeReport>): m is PipeReport =>
  m.type === "report" &&
  typeof m.session === "string" &&
  typeof m.cwd === "string" &&
  Array.isArray(m.servers) &&
  m.servers.every((s) => typeof s === "string") &&
  typeof m.key === "string" &&
  m.key.length > 0 &&
  m.key.length <= 100 &&
  (m.kind === undefined || m.kind === "escalation" || m.kind === "gate") &&
  // Only a lead's gate for sessions names no task or attempt.
  ((typeof m.task === "string" && typeof m.attempt === "string") || (m.kind === "gate" && m.task === undefined && m.attempt === undefined && typeof m.sessions === "number")) &&
  (m.kind !== undefined || m.outcome === "succeeded" || m.outcome === "failed") &&
  typeof m.text === "string" &&
  (m.files === undefined || (Array.isArray(m.files) && m.files.every((f) => typeof f === "string"))) &&
  (m.pr === undefined || typeof m.pr === "string");

const isBuilderTool = (m: Partial<PipeBuilderTool>): m is PipeBuilderTool =>
  m.type === "builder-tool" && typeof m.session === "string" && typeof m.cwd === "string" && typeof m.tool === "string" && m.tool.length > 0 && m.tool.length <= 100 && !!m.input && typeof m.input === "object" && !Array.isArray(m.input);

// Checks who it is from and which event it is, not its data's fields, which are the agent's own.
const isAgentEvent = (m: { [K in keyof PipeAgentEvent]?: unknown }): m is PipeAgentEvent =>
  m.type === "agent-event" &&
  isSource(m.source) &&
  typeof m.session === "string" &&
  SESSION.test(m.session) &&
  typeof m.thread === "string" &&
  SESSION.test(m.thread) &&
  isAgentEventName(m.event) &&
  typeof m.at === "number" &&
  Number.isFinite(m.at) &&
  (m.forkedFrom === undefined || isForkedFrom(m.forkedFrom)) &&
  !!m.data &&
  typeof m.data === "object" &&
  !Array.isArray(m.data);

const isAgentFooter = (m: { [K in keyof PipeAgentFooter]?: unknown }): m is PipeAgentFooter =>
  m.type === "agent-footer" &&
  isSource(m.source) &&
  typeof m.session === "string" &&
  SESSION.test(m.session) &&
  (m.name === null || typeof m.name === "string") &&
  (m.contextWindow === null || typeof m.contextWindow === "number") &&
  typeof m.used === "boolean" &&
  (m.ready === undefined || typeof m.ready === "boolean") &&
  (m.promptAt === undefined || (typeof m.promptAt === "number" && Number.isFinite(m.promptAt))) &&
  (m.parent === undefined || Number.isInteger(m.parent)) &&
  typeof m.at === "number" &&
  Number.isFinite(m.at);

const isAgentWindow = (m: { [K in keyof PipeAgentWindow]?: unknown }): m is PipeAgentWindow =>
  m.type === "agent-window" && isSource(m.source) && typeof m.session === "string" && SESSION.test(m.session) && typeof m.at === "number" && Number.isFinite(m.at);

const isAgentNotes = (m: { [K in keyof PipeAgentNotes]?: unknown }): m is PipeAgentNotes =>
  m.type === "agent-notes" && isSource(m.source) && typeof m.session === "string" && SESSION.test(m.session) && typeof m.thread === "string" && SESSION.test(m.thread);

const isAgentSession = (m: { [K in keyof PipeAgentSession]?: unknown }): m is PipeAgentSession => m.type === "agent-session" && isSource(m.source) && typeof m.session === "string" && SESSION.test(m.session);

const isWake = (m: Partial<PipeWake>): m is PipeWake => m.type === "wake" && typeof m.session === "string" && typeof m.text === "string" && !!m.text.trim();

const isAskExpert = (m: Partial<PipeAskExpert>): m is PipeAskExpert =>
  m.type === "ask-expert" &&
  typeof m.session === "string" &&
  typeof m.cwd === "string" &&
  Array.isArray(m.servers) &&
  m.servers.every((s) => typeof s === "string") &&
  typeof m.expert === "string" &&
  typeof m.question === "string" &&
  typeof m.blocking === "boolean" &&
  typeof m.key === "string" &&
  m.key.length > 0 &&
  m.key.length <= 100;

/** Writes a connection's one answer and ends it: whether the line went into the pipe. */
async function writeLast(socket: Socket, answer: PipeAnswer | PipeAgentAnswer): Promise<boolean> {
  const written = await new Promise<boolean>((resolve) => {
    if (socket.destroyed || !socket.writable) return resolve(false);
    socket.write(JSON.stringify(answer) + "\n", (err) => resolve(!err));
  });
  socket.end();
  return written;
}

export async function createPipeServer(o: PipeServerOptions): Promise<PipeServer> {
  const platform = o.platform ?? process.platform;
  const address = o.address ?? pipeAddress(o.claudeDir, platform);
  const token = newToken();
  const tokenBytes = Buffer.from(token);
  const registered = new Map<string, Hooked & { socket: Socket; settingsKey: string }>();
  const sockets = new Set<Socket>();
  // By bytes: a token of as many characters, some of them not ASCII, is longer in bytes.
  const hasToken = (m: { token?: unknown }) => typeof m.token === "string" && Buffer.byteLength(m.token) === tokenBytes.length && timingSafeEqual(Buffer.from(m.token), tokenBytes);

  const register = (socket: Socket, hello: PipeHello) => {
    let gone = () => {};
    const closed = new Promise<void>((resolve) => (gone = resolve));
    const entry: Hooked & { socket: Socket; settingsKey: string } = {
      session: hello.session,
      source: hello.source ?? "claude-code",
      cwd: hello.cwd,
      since: hello.since,
      messages: hello.messages === true,
      endsTurns: hello.endsTurns === true,
      experts: hello.experts === true,
      rejections: hello.rejections === true,
      multiplayer: hello.multiplayer === true,
      agreesOnConflicts: hello.agreesOnConflicts === true,
      root: hello.root,
      version: hello.version,
      env: hello.env && typeof hello.env === "object" ? sessionEnv(hello.env) : {},
      socket,
      settingsKey: newToken(),
      closed,
      send: (line) => {
        writeLine(socket, line);
        if (line.type === "superseded") socket.end();
      },
    };
    socket.on("close", () => {
      gone();
      if (registered.get(entry.session) !== entry) return;
      registered.delete(entry.session);
      o.onChange(entry.session);
    });
    const current = registered.get(hello.session);
    if (current && !keeps(entry, current)) {
      entry.send({ type: "superseded", reason: compareVersions(entry.version, current.version) < 0 ? "newer" : "window" });
      return;
    }
    registered.set(hello.session, entry);
    entry.send({ type: "settings-key", key: entry.settingsKey });
    if (current) current.send({ type: "superseded", reason: compareVersions(current.version, entry.version) < 0 ? "newer" : "window" });
    o.onChange(hello.session);
  };

  const answer = async (socket: Socket, request: PipeAsk) => {
    const hooked = registered.get(request.session);
    const told: Told = hooked
      ? await o.ask({ ...request, cwd: hooked.cwd }).catch((err: unknown) => ({ text: `The earlier session couldn't be asked: ${String((err as Error)?.message ?? err)}. Carry on without the answer.`, failed: true as const }))
      : { text: cantBeAsked(request), failed: true };
    writeLine(socket, { type: "answer", ...told });
    socket.end();
  };

  const answerExpert = async (socket: Socket, request: PipeAskExpert, askExpert: NonNullable<PipeServerOptions["askExpert"]>) => {
    const hooked = registered.get(request.session);
    const unreachable = (why: string): Told => ({ text: expertText("EXPERT_RUNNER_UNREACHABLE", { expert: request.expert, id: request.key, words: why }), failed: true, code: "EXPERT_RUNNER_UNREACHABLE" });
    const { shown, ...told }: ExpertTold = hooked
      ? await askExpert({ ...request, cwd: hooked.cwd }).catch((err: unknown) => unreachable(String((err as Error)?.message ?? err)))
      : unreachable("this session isn't connected to it");
    // Written only once the line has gone into the pipe: a script that has gone (its timeout, an
    // interrupted call) leaves the end unshown, so it reaches the session again, later.
    const written = await writeLast(socket, { type: "answer", ...told });
    await shown?.(written);
  };

  // A start, a report or a builder tool's call: answered for a session whose hooks module is registered, in its folder.
  const runFor = async <R extends PipeStartSession | PipeReport | PipeBuilderTool>(socket: Socket, request: R, run: (request: R) => Promise<Told>, unreachable: (words: string) => string) => {
    const hooked = registered.get(request.session);
    const told: Told = hooked
      ? await run({ ...request, cwd: hooked.cwd }).catch((err: unknown) => ({ text: unreachable(String((err as Error)?.message ?? err)), failed: true as const }))
      : { text: unreachable("this session isn't connected to Isoplan's runner"), failed: true };
    writeLine(socket, { type: "answer", ...told });
    socket.end();
  };

  const wake = async (socket: Socket, request: PipeWake) => {
    const gone = new AbortController();
    socket.once("close", () => gone.abort());
    const woken: Woken =
      registered.has(request.session) && o.wake ? await o.wake(request.session, request.text, gone.signal).catch((err: unknown) => (o.log(`couldn't wake ${request.session}: ${String((err as Error)?.message ?? err)}`), "not-now" as const)) : "not-driven";
    const answers: Record<Woken, PipeAnswer> = {
      woken: { type: "answer", text: "woken" },
      "not-driven": { type: "answer", text: "This runner doesn't drive the session.", failed: true },
      "not-now": { type: "answer", text: "The runner drives the session but couldn't start a turn with the message now.", failed: true, driven: true },
    };
    writeLine(socket, answers[woken]);
    socket.end();
  };

  const notices = async (socket: Socket, request: PipeNotices, of: NonNullable<PipeServerOptions["notices"]>) => {
    const line: NoticesLine = { type: "notices", notices: await of(request.session, request.cwd).catch((err: unknown) => (o.log(`couldn't work out ${request.session}'s notices: ${String((err as Error)?.message ?? err)}`), [])) };
    writeLine(socket, line);
    socket.end();
  };

  // A take or a reject from the band is logged as it comes and with what it answered, so one that did nothing can be traced.
  const take = async (socket: Socket, request: PipeTake, run: NonNullable<PipeServerOptions["take"]>) => {
    o.log(`the band of ${request.session} asks to take the handover ${request.code}`);
    const told: Told = registered.has(request.session)
      ? await run(request.session, request.code).catch((err: unknown) => ({ text: `The handover couldn't be taken: ${String((err as Error)?.message ?? err)}`, failed: true as const }))
      : { text: notConnectedYetText(request.source ?? "claude-code"), failed: true };
    o.log(`take of ${request.code} for ${request.session}${told.failed ? " failed" : ""}: ${told.text}`);
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  const reject = (socket: Socket, request: PipeReject, run: NonNullable<PipeServerOptions["reject"]>) => {
    o.log(`the band of ${request.session} asks to reject the handover ${request.id}`);
    const told: Told = registered.has(request.session) ? run(request.id) : { text: notConnectedYetText(request.source ?? "claude-code"), failed: true };
    o.log(`reject of ${request.id} for ${request.session}${told.failed ? " failed" : ""}: ${told.text}`);
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  const remindLater = (socket: Socket, request: PipeRemindLater, run: NonNullable<PipeServerOptions["remindLater"]>) => {
    const told: Told = registered.has(request.session) ? run(request.ids, request.until) : { text: notConnectedYetText(request.source ?? "claude-code"), failed: true };
    o.log(`remind-later of ${request.ids.join(", ")} for ${request.session}${told.failed ? " failed" : ""}: ${told.text}`);
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  // Whether `key` is the one the session's registered hooks module was given, compared by bytes in constant time.
  const isKeyOf = (session: string, key: unknown) => {
    const hooked = registered.get(session);
    if (!hooked || typeof key !== "string") return false;
    const [held, given] = [Buffer.from(hooked.settingsKey), Buffer.from(key)];
    return held.length === given.length && timingSafeEqual(held, given);
  };

  // Never logged with what it holds: a message's words are its two people's.
  const multiplayer = async (socket: Socket, m: PipeMultiplayer, run: NonNullable<PipeServerOptions["multiplayer"]>) => {
    const hooked = registered.get(m.session);
    const keyed = "personKey" in m.request && isKeyOf(m.session, m.request.personKey);
    const told: Told = hooked
      ? await run({ ...m, cwd: hooked.cwd }, keyed).catch(() => ({ text: "Something went wrong in Isoplan on this computer, so this wasn't done. Try again in a minute.", failed: true as const }))
      : { text: "This session isn't connected to Isoplan on this computer yet: try again in a moment.", failed: true };
    if (m.request.do !== "point-shown") o.log(`${m.session} asks for a multiplayer ${m.request.do}${told.failed ? ": not done" : ""}`);
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  // Never logged with what it holds, which is two agents' words on their people's work.
  const conflict = async (socket: Socket, m: PipeConflict, run: NonNullable<PipeServerOptions["conflicts"]>) => {
    const hooked = registered.get(m.session);
    const told: Told = hooked ? await run({ ...m, cwd: hooked.cwd }).catch((err: unknown) => (o.log(`${m.session}'s word on a conflict failed: ${String((err as Error)?.message ?? err)}`), { text: NOT_CONNECTED, failed: true as const })) : { text: NOT_CONNECTED, failed: true };
    if (m.request.do !== "shown") o.log(`${m.session} says something about a conflict${told.failed ? ": not sent" : ""}`);
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  // Only with that key.
  const settingsChange = async (socket: Socket, request: PipeSettingsChange, run: NonNullable<PipeServerOptions["settingsChange"]>) => {
    const keyed = isKeyOf(request.session, request.key);
    o.log(`${request.session} asks to change settings at ${request.server} (${request.change.op})${keyed ? "" : ", without its band's key: refused"}`);
    const told: Told = keyed ? await run(request).catch((err: unknown) => ({ text: `The change couldn't be made: ${String((err as Error)?.message ?? err)}`, failed: true as const })) : { text: agentWords(registered.get(request.session)?.source ?? "claude-code").settingsByThePersonAlone, failed: true };
    writeLine(socket, { type: "answer", ...told } satisfies PipeAnswer);
    socket.end();
  };

  // Answers a coding agent with what `run` gives, when its session is registered as that agent's.
  const forAgent = async (socket: Socket, from: { session: string; source: Source }, what: string, run: () => Promise<AgentAnswerToGive & Pick<PipeAgentAnswer, "about">>) => {
    const isRegistered = registered.get(from.session)?.source === from.source;
    const { shown, ...answered }: AgentAnswerToGive & Pick<PipeAgentAnswer, "about" | "unregistered"> = isRegistered
      ? await run().catch((err: unknown) => (o.log(`couldn't take a ${what} of ${from.session}: ${String((err as Error)?.message ?? err)}`), {}))
      : { unregistered: true };
    const written = await writeLast(socket, { type: "agent-answer", ...answered } satisfies PipeAgentAnswer);
    await shown?.(written);
  };
  const agentEvent = (socket: Socket, { type: _type, v: _v, token: _token, ...event }: PipeAgentEvent, run: NonNullable<PipeServerOptions["agentEvent"]>) => forAgent(socket, event, event.event, () => run(event));
  const agentFooter = (socket: Socket, { type: _type, v: _v, token: _token, ...read }: PipeAgentFooter, run: NonNullable<PipeServerOptions["agentFooter"]>) => forAgent(socket, read, "footer", () => run(read));
  const agentWindow = (socket: Socket, { type: _type, v: _v, token: _token, ...open }: PipeAgentWindow, run: NonNullable<PipeServerOptions["agentWindow"]>) => forAgent(socket, open, "window", () => run(open));
  const agentNotes = (socket: Socket, { type: _type, v: _v, token: _token, ...asked }: PipeAgentNotes, run: NonNullable<PipeServerOptions["agentNotes"]>) => forAgent(socket, asked, "request for notes", () => run(asked));
  const agentSession = (socket: Socket, asked: PipeAgentSession, run: NonNullable<PipeServerOptions["agentSession"]>) => forAgent(socket, asked, "question about the session", async () => ({ about: await run(asked.session) }));

  const close = async (socket: Socket, request: PipeClose) => {
    const closed = o.close ? await o.close(request.close, request.remove === true).catch((err: unknown) => (o.log(`couldn't close ${request.close}: ${String((err as Error)?.message ?? err)}`), false)) : false;
    writeLine(socket, { type: "closed", closed });
    socket.end();
  };

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => {});
    let said = false;
    let greeted = false;
    readLines(socket, (value) => {
      const m = (value ?? {}) as Partial<PipeHello & PipeAsk> & Partial<PipeAskExpert> & Partial<PipeWake> & Partial<PipeStartSession> & Partial<PipeReport> & Partial<PipeNotices> & Partial<PipeTake> & Partial<PipeReject> & Partial<PipeRemindLater> & Partial<PipeBuilderTool> & Partial<PipeSettingsChange>;
      const hi = m as Partial<PipeHi>;
      if (!said && !greeted && hi.type === "hi" && typeof hi.nonce === "string" && hi.nonce.length <= 200) {
        greeted = true;
        return writeLine(socket, { type: "proof", proof: proofOf(token, hi.nonce) });
      }
      // One message per connection after the hi; any other, or one without the token, closes it.
      if (said || !hasToken(m)) return void socket.destroy();
      said = true;
      if (isHello(m)) return register(socket, m);
      if (isAsk(m)) return void answer(socket, m);
      if (o.askExpert && isAskExpert(m)) return void answerExpert(socket, m, o.askExpert);
      if (o.startSession && isStartSession(m)) return void runFor(socket, m, o.startSession, unreachableText);
      if (o.report && isReport(m)) return void runFor(socket, m, o.report, unreachableReportText);
      if (o.builderTool && isBuilderTool(m)) return void runFor(socket, m, o.builderTool, builderToolUnreachableText);
      if (o.notices && isNotices(m)) return void notices(socket, m, o.notices);
      if (o.take && isTake(m)) return void take(socket, m, o.take);
      if (o.reject && isReject(m)) return reject(socket, m, o.reject);
      if (o.remindLater && isRemindLater(m)) return remindLater(socket, m, o.remindLater);
      if (o.settingsChange && isSettingsChange(m)) return void settingsChange(socket, m, o.settingsChange);
      if (o.agentEvent && isAgentEvent(m)) return void agentEvent(socket, m, o.agentEvent);
      if (o.agentFooter && isAgentFooter(m)) return void agentFooter(socket, m, o.agentFooter);
      if (o.agentWindow && isAgentWindow(m)) return void agentWindow(socket, m, o.agentWindow);
      if (o.agentNotes && isAgentNotes(m)) return void agentNotes(socket, m, o.agentNotes);
      if (o.agentSession && isAgentSession(m)) return void agentSession(socket, m, o.agentSession);
      if (o.multiplayer && isMultiplayer(value as object)) return void multiplayer(socket, value as PipeMultiplayer, o.multiplayer);
      if (o.conflicts && isPipeConflict(value as object)) return void conflict(socket, value as PipeConflict, o.conflicts);
      if (isClose(m)) return void close(socket, m);
      if (isWake(m)) return void wake(socket, m);
      socket.destroy();
    });
  });
  await preparePipe(address, platform);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => (server.off("error", reject), resolve()));
  });
  server.on("error", (err) => o.log(`the runner's pipe: ${err.message}`));
  await writePipeInfo(o.claudeDir, { address, token });
  return {
    address,
    hooked: (session) => registered.get(session) ?? null,
    all: () => [...registered.values()],
    async close() {
      const closing = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await closing;
    },
  };
}
