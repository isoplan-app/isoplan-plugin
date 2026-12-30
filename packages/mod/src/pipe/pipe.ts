// The local pipe between the machine's runner and the sessions' hooks modules (ADR 0007 step 2):
// one per user per machine, served by the runner's worker (server.ts). On Windows it is a named
// pipe, on macOS and Linux a Unix socket in a folder only this user can open, <claude dir>/isoplan/
// pipe/; either way its name is new for each worker, so a worker that stops never takes the next
// one's away. The worker writes where it is, with a token it makes as it starts, to <claude dir>/
// isoplan/runner/pipe.json, which only this user can read (the user's own profile on Windows, mode
// 0600 elsewhere), and every message to the runner carries that token, so a process of another
// user can't use the runner's pipe.
//
// On Windows any user can list pipe names, and can make a pipe under a name pipe.json still names
// once its worker has gone (Windows lets other users only read the runner's own pipe, not write to
// it). So the runner proves it knows the token before it is sent anything: a client's first line is
// a `hi` with a new nonce, the runner answers with the nonce's HMAC under the token (`proof`), and a
// client drops a pipe that doesn't (openPipe).
//
// Each side writes one JSON object per line. A hooks module's end (client.ts, `dist/pipe.js`) says
// hello for its session and is sent that session's lines (src/lines.ts); the ask_earlier_session script
// (src/ask/main.ts) asks once and is sent the answer, and so does the ask_expert script
// (src/ask/expert-main.ts, protocol 0.13.0), whose connection a runner from before experts closes,
// as it does on any message it doesn't know, and which the runner answers from this computer's
// instance of the expert (isoplan-app#340), and so does the start_session script (src/lead/main.ts,
// isoplan-app#253). A hooks module's end asks for its session's notices as the session starts
// (`notices`, isoplan-app#469), answered with a NoticesLine from what the offices already sent, and the
// band's Take it asks the runner to take a handover in the session (`take`, through dist/ask.js --take),
// as Accept on the handover's page does, and its Reject to reject one (`reject`, through dist/ask.js
// --reject); the desktop app (packages/app) asks the runner
// to close one of its own headless sessions (`close`, closeSession), and with `remove` to remove it
// too (#129), and is told whether it did. A runner from before `remove` ignores it and only closes.
//
// A session of another coding agent (isoplan-app#489) is reached through that agent's Isoplan MCP
// server in place of a hooks module: its hello names its `source`, and each of the agent's hooks
// sends one `agent-event`, answered with what goes back into the agent (`agent-answer`). Session ids
// on the pipe are bare whatever the source. A runner from before other agents ignores a hello's
// `source`, and would look for a Claude Code transcript of that session, and closes the connection
// on an `agent-event`: whoever says hello for one makes sure first that the runner is new enough.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import net, { type Socket } from "node:net";
import path from "node:path";
import type { MultiplayerStart, Outcome } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { ExpertTextCode } from "../ask/expert-text.js";
import type { BeingSettled } from "../conflicts/being-settled.js";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import type { SettingsChange } from "../settings/office.js";

/** What a hooks module's end says as it connects: the session it is for, and how its hooks module runs. */
export interface PipeHello {
  type: "hello";
  v: 1;
  token: string;
  session: string;
  /** The coding agent the session runs in (isoplan-app#489); absent, Claude Code. */
  source?: Source;
  /** The session's folder. */
  cwd: string;
  /** When the hooks module started, in ms: of one version, the later window's keeps the session. */
  since: number;
  /** The hooks module can submit a prompt, so the session takes messages from the floor. */
  messages: boolean;
  /** The hooks module can end the running turn; absent from an earlier version's. */
  endsTurns?: boolean;
  /** The hooks module gives its agent ask_expert once the server says whom it may ask; absent from an earlier version's. */
  experts?: true;
  /** The hooks module shows that a handover its person made was rejected (isoplan-app#469); absent from an earlier version's. */
  rejections?: true;
  /** The hooks module can take part in a multiplayer session (isoplan-app#530); absent from an earlier version's. */
  multiplayer?: true;
  /** The hooks module's agent can agree with another on the lines both changed (isoplan-app#490); absent from an earlier version's. */
  agreesOnConflicts?: true;
  /** The plugin's folder the hooks module runs from, and its version. */
  root: string;
  version: string;
  /** The variables of the session's own environment the runner reports it by (SESSION_ENV). */
  env?: Record<string, string>;
}

/**
 * What the ask_earlier_session script sends: a question for the room, or that the agent was shown one's end (`ack`), or a report (`ackReport`, isoplan-app#360).
 * For ask_lead (isoplan-app#361): a question for the session's lead, with `lead`, the attempt it works on; for reply, the lead's
 * `answer` to the question `reply`; or that the lead was shown a question (`ackQuestion`).
 * For the lead's message tool (isoplan-app#362): a `message` to the session of an attempt it started;
 * or that the session was shown a message from its lead (`ackMessage`).
 */
export interface PipeAsk {
  type: "ask";
  v: 1;
  token: string;
  session: string;
  /** The coding agent it comes from, for the words of an answer that says the session isn't here; absent for Claude Code. */
  source?: Source;
  cwd: string;
  /** The office servers that gave the session its rights. */
  servers: string[];
  key?: string;
  question?: string;
  ack?: string;
  ackReport?: string;
  /** The lead was shown an escalation (isoplan-app#363), or the session how its decision gate ended. */
  ackEscalation?: string;
  ackGate?: string;
  lead?: { task: string; attempt: string };
  reply?: string;
  answer?: string;
  ackQuestion?: string;
  message?: { attempt: string; text: string };
  ackMessage?: string;
}

/** What the ask_expert script sends: a question for one of the office's experts. */
export interface PipeAskExpert {
  type: "ask-expert";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  /** The office servers whose rights list the expert. */
  servers: string[];
  expert: string;
  question: string;
  /** Wait for the answer, up to the runner's expertWaitSeconds, rather than return once it is asked. */
  blocking: boolean;
  /** The tool call's id: asked again under it, it is the same question. */
  key: string;
}

/**
 * What the employee builder's tools' script sends (isoplan-app#456): a call of one of the tools,
 * `tool` by its name, with what the agent gave. The runner sends it to the first office that gives the
 * session the tools (runner/builder-tools-offered.ts), as this session.
 */
export interface PipeBuilderTool {
  type: "builder-tool";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  tool: string;
  input: Record<string, unknown>;
}

/** What the start_session script sends (isoplan-app#253): start a session for a new task (`spec`) or another attempt at one of the session's (`task`). */
export interface PipeStartSession {
  type: "start-session";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  /** The office servers that let the session start sessions. */
  servers: string[];
  /** The tool call's id: sent again under it, it is the same start. */
  key: string;
  spec?: string;
  task?: string;
  deps: string[];
}

/**
 * What the report tool's script sends (isoplan-app#360): the session's one report of the attempt it
 * works on, with its `outcome`. With `kind` (isoplan-app#363): an `escalation`, whose `text` is its
 * reason, with `details`; or a `gate`, whose `text` is its question, with `options`, or, from a lead,
 * `sessions` and no task or attempt.
 */
export interface PipeReport {
  type: "report";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  /** The office servers that said the session works on the attempt. */
  servers: string[];
  /** The tool call's id: sent again under it, it is the same report. */
  key: string;
  kind?: "escalation" | "gate";
  task?: string;
  attempt?: string;
  outcome?: Outcome;
  text: string;
  files?: string[];
  pr?: string;
  details?: string;
  options?: { label: string; description?: string }[];
  sessions?: number;
}

/**
 * What the hooks module sends, through the ask_earlier_session script, once the session's agent has
 * ended its turn with a message waiting for it: the runner, when it drives the session, starts a turn
 * with `text` as soon as no turn runs. Answered "woken"; or failed, with `driven` when the runner
 * drives the session but couldn't start the turn now, so the hooks module keeps the message.
 */
export interface PipeWake {
  type: "wake";
  v: 1;
  token: string;
  session: string;
  text: string;
}

/** How a wake went: the turn started, the runner doesn't drive the session, or it does but couldn't start the turn now. */
export type Woken = "woken" | "not-driven" | "not-now";

/** What a hooks module's end asks as its session starts (isoplan-app#469): the session's notices. A runner from before them closes the connection. */
export interface PipeNotices {
  type: "notices";
  v: 1;
  token: string;
  session: string;
  cwd: string;
}

/** What the band's Take it sends (isoplan-app#469): take the handover with take code `code` in the session, as Accept on its page does. Answered as an ask is. */
export interface PipeTake {
  type: "take";
  v: 1;
  token: string;
  session: string;
  /** As an ask's. */
  source?: Source;
  code: string;
}

/** What the band's Reject sends (isoplan-app#469): reject the handover `id`, waiting for the session's person, through the office it waits in. Answered as an ask is. */
export interface PipeReject {
  type: "reject";
  v: 1;
  token: string;
  session: string;
  /** As an ask's. */
  source?: Source;
  id: string;
}

/** What the band's remind-me-later sends (isoplan-app#469): hide the waiting handovers `ids` in every session on this machine until `until` (ms). Answered as an ask is. */
export interface PipeRemindLater {
  type: "remind-later";
  v: 1;
  token: string;
  session: string;
  /** As an ask's. */
  source?: Source;
  ids: string[];
  until: number;
}

/**
 * What a coding agent's Isoplan MCP server sends for each of the agent's hooks (isoplan-app#489), one
 * per connection. Any process that holds the pipe's token may send one, not only the connection that
 * said hello for the session: a subagent's come from an MCP server of its own. It is taken only while
 * the session it names is registered, and as one of the same source.
 */
export type PipeAgentEvent = { type: "agent-event"; v: 1; token: string } & AgentEvent;

/**
 * What a coding agent shows at a session's footer, which its Isoplan MCP server is asked to draw about
 * once a second while the session is open on a screen: sent as an `agent-event` is, when it says
 * something new, and otherwise every few seconds, which says the session is still there
 * (runner/hook-fed-reporting.ts).
 */
export interface PipeAgentFooter {
  type: "agent-footer";
  v: 1;
  token: string;
  source: Source;
  /** The session's bare id. */
  session: string;
  /** The name the agent gives the session; null while it has none. */
  name: string | null;
  /** Its model's context window in tokens; null when the agent doesn't say. */
  contextWindow: number | null;
  /** It shows tokens used, which it does from the session's first answer on. */
  used: boolean;
  /**
   * The session takes a prompt now: no turn of its lead runs. A model call that fails for good ends a
   * turn without a hook, and this is the one sign of that (agent-events/turns.ts). Absent when the agent
   * doesn't say.
   */
  ready?: boolean;
  /**
   * When a prompt last came in the session, in ms, one that Isoplan used too: the runner is told of no
   * other sign of those, as they begin no turn. Absent while none did.
   */
  promptAt?: number;
  /**
   * The process that keeps the session, by its number: the agent's window, or the server its windows
   * share (runner/closed-windows.ts). Absent from an earlier version's.
   */
  parent?: number;
  /** When it was read, in ms. */
  at: number;
}

/** That a session whose footer Isoplan isn't asked to draw is open on a screen now: the answer to an `is-window-open` line, sent as an `agent-event` is, and only where that can be told. */
export interface PipeAgentWindow {
  type: "agent-window";
  v: 1;
  token: string;
  source: Source;
  session: string;
  /** When that was so, in ms. */
  at: number;
}

/** What Isoplan's tool that shows an agent its notes sends, as an `agent-event` is: the answer's `context` is the notes that wait for the agent `thread`, which it then has. */
export interface PipeAgentNotes {
  type: "agent-notes";
  v: 1;
  token: string;
  source: Source;
  session: string;
  thread: string;
}

/**
 * What Isoplan's tools in a coding agent ask before they hand its session over, take into it or ask for
 * it, sent as an `agent-event` is: the answer's `about` is what the runner knows of the session. The MCP
 * server that runs the tool may be new since the session's last event, so it keeps none of this itself.
 */
export interface PipeAgentSession {
  type: "agent-session";
  v: 1;
  token: string;
  source: Source;
  session: string;
}

export interface AboutAgentSession {
  /** The session's own folder; null until an event of it named one. */
  folder: string | null;
  /** The files its lead changed, absolute, newest first: a handover is made from the checkout they are in (handoff/worked-in.ts). */
  editedFiles: string[];
  /** Whether a prompt of it has gone to the model; true too when that isn't known. */
  hasTurns: boolean;
  /** Whether it is known that none has, also by how it began: a multiplayer session is joined only in such a one (codex/join). */
  isNew: boolean;
  /** Each office's data-layer address, and whether it takes this agent's sessions: null while that isn't known, when nothing may be sent to it either (runner/sources-offices-take.ts). */
  officesTake: Record<string, boolean | null>;
  /** The data-layer addresses of those this computer isn't paired with, or not any more. An app from before this says nothing of it. */
  officesUnpaired?: string[];
  /** It is a fork that may hold a colleague's conversation: it isn't known now what it was made from (multiplayer/forks.ts). */
  mayBeACopy?: true;
  /** What its agent is settling with another agent through agree_on_conflict (isoplan-app#490). */
  conflictFiles?: BeingSettled[];
}

/** What goes back into a coding agent with the answer to one of its hooks; empty when nothing does. */
export interface AgentAnswer {
  /** Text for the agent alone, added to what it reads next. */
  context?: string;
  /** One short line for the person, shown in their session. */
  notice?: string;
  /** On a Stop only: the turn goes on, with this as what the agent is told. The person sees it too. */
  hold?: string;
}

/** The runner's one answer to an `agent-event`, an `agent-footer`, an `agent-window`, an `agent-notes` or an `agent-session`. */
export interface PipeAgentAnswer extends AgentAnswer {
  type: "agent-answer";
  /** To an `agent-session` only; absent from that too when the runner couldn't tell. */
  about?: AboutAgentSession;
  /** The session isn't registered as that source's now, so the event was dropped: say hello for it and send the event again. */
  unregistered?: true;
}

/** What the desktop app sends: close the runner's headless session that status.json names by `close`. */
export interface PipeClose {
  type: "close";
  v: 1;
  token: string;
  close: string;
  /** End and remove: the runner forgets the session, so it is never opened again. */
  remove?: true;
}

/** The runner's one answer to a close: true when it closed the session (its process ended, or it had none running), false when it didn't. */
export interface PipeClosed {
  type: "closed";
  closed: boolean;
}

/** A client's first line: a nonce for the runner to prove it knows the token with. */
export interface PipeHi {
  type: "hi";
  v: 1;
  nonce: string;
}

/** The runner's answer to a hi: the nonce's HMAC under the token. */
export interface PipeProof {
  type: "proof";
  proof: string;
}

/** The runner's one answer to an ask: what the agent is told, and `failed` when the ask failed, so the tool reports an error; an expert ask's says where it stands by `code`. */
export interface PipeAnswer {
  type: "answer";
  text: string;
  /** A settings change's invite link (isoplan-app#516). */
  link?: string;
  failed?: true;
  /** An outcome of a multiplayer session's message, an invitation, or an end that the runner holds, since the office can't be reached (isoplan-app#530): the other person isn't told yet. */
  held?: true;
  /** A refused outcome of a multiplayer session's message that has one already, so none is owed any more (isoplan-app#530). */
  settled?: true;
  /** What the session that asked has joined, from its office (multiplayer/join-from-session.ts). */
  start?: MultiplayerStart;
  code?: ExpertTextCode;
  /** A wake that failed in a session the runner drives. */
  driven?: true;
}

/**
 * A change to an office's settings from the settings menu in a session's band (isoplan-app#513):
 * taken only with `key`, the one the runner gave that session's registered hooks module in its
 * `settings-key` line, so only the band's person's own keys make it, never a script the agent runs.
 */
export interface PipeSettingsChange {
  type: "settings-change";
  v: 1;
  token: string;
  session: string;
  key: string;
  /** The office server's data-layer address, as config.json names it. */
  server: string;
  change: SettingsChange;
}

/** What the agent is told by an ask, as the runner works it out. */
export type Told = Omit<PipeAnswer, "type">;

/**
 * What the agent is told by an expert ask; for an end, `shown`, to call once the answer was written
 * to the ask_expert script (`written`) or couldn't be: an end not written reaches the session later,
 * with one of its agent's next tool results (runner/expert-questions-asked-here.ts).
 */
export type ExpertTold = Told & { shown?: (written: boolean) => Promise<void> };

/**
 * An agent's answer as the runner works it out, with `shown`, to call once its line was written to the
 * process that asked (`written`) or couldn't be: a note not written goes with a later event instead.
 */
export type AgentAnswerToGive = AgentAnswer & { shown?: (written: boolean) => void | Promise<void> };

/** Where the worker's pipe is, as pipe.json holds it. */
export interface PipeInfo {
  address: string;
  token: string;
}

export const pipeInfoPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "pipe.json");

/** A new address for a worker's pipe, its name random: a named pipe on Windows, else a socket in this user's own folder. */
export function pipeAddress(claudeDir: string, platform: NodeJS.Platform = process.platform, random = () => randomBytes(8).toString("hex")): string {
  if (platform === "win32") return `\\\\.\\pipe\\isoplan-runner-${random()}`;
  return path.posix.join(claudeDir.replace(/\\/g, "/"), "isoplan", "pipe", `runner-${random()}.sock`);
}

export const newToken = () => randomBytes(32).toString("hex");
export const newNonce = () => randomBytes(16).toString("hex");
export const proofOf = (token: string, nonce: string) => createHmac("sha256", token).update(nonce).digest("hex");

/** Makes the socket's folder, this user's alone (none on Windows). */
export async function preparePipe(address: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform === "win32") return;
  const dir = path.dirname(address);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
}

/** The variables of a session's environment its hooks module's end passes on, which the runner reports that session by (report-session.ts). */
export const SESSION_ENV = ["CLAUDE_CODE_PLUGIN_CACHE_DIR", "CLAUDE_CODE_PLUGIN_DIRS", "DISABLE_UPDATES", "DISABLE_AUTOUPDATER", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "FORCE_AUTOUPDATE_PLUGINS"] as const;

/** Those of SESSION_ENV that `env` sets. */
export const sessionEnv = (env: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(SESSION_ENV.flatMap((name) => (typeof env[name] === "string" ? [[name, env[name] as string]] : [])));

/** Writes pipe.json whole (a reader never sees half of it), readable by this user alone. */
export async function writePipeInfo(claudeDir: string, info: PipeInfo): Promise<void> {
  const file = pipeInfoPath(claudeDir);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(info) + "\n", { mode: 0o600 });
  await fs.rename(temp, file);
}

export async function readPipeInfo(claudeDir: string): Promise<PipeInfo | null> {
  try {
    const { address, token } = JSON.parse(await fs.readFile(pipeInfoPath(claudeDir), "utf8")) as Partial<PipeInfo>;
    return typeof address === "string" && typeof token === "string" ? { address, token } : null;
  } catch {
    return null;
  }
}

// How long a client waits for the runner's proof; the runner answers at once.
const PROOF_WAIT_MS = 5000;

/**
 * Connects to the pipe at `info.address` and has the runner prove it knows the token (see above).
 * Resolves the socket once it has, with every later line given to `onLine`; null when the pipe
 * can't be reached or doesn't prove it, and then nothing of the client's went to it.
 */
export function openPipe(info: PipeInfo, onLine: (value: unknown) => void): Promise<Socket | null> {
  return new Promise((resolve) => {
    const nonce = newNonce();
    const want = Buffer.from(proofOf(info.token, nonce));
    let proven = false;
    const socket = net.connect(info.address);
    const fail = () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(null);
    };
    const timer = setTimeout(fail, PROOF_WAIT_MS);
    socket.once("connect", () => writeLine(socket, { type: "hi", v: 1, nonce } satisfies PipeHi));
    socket.on("error", () => {}).once("close", () => proven || fail());
    readLines(socket, (value) => {
      if (proven) return onLine(value);
      const said = value as Partial<PipeProof> | null;
      const proof = said?.type === "proof" ? said.proof : undefined;
      if (typeof proof !== "string" || Buffer.byteLength(proof) !== want.length || !timingSafeEqual(Buffer.from(proof), want)) return fail();
      proven = true;
      clearTimeout(timer);
      resolve(socket);
    });
  });
}

/**
 * Asks the worker whose pipe pipe.json names to close its headless session `close` (status.ts): true
 * once it closed it, false when the worker didn't, null when the pipe can't be reached, and "no answer"
 * when the worker went, or didn't answer within `waitMs`, after it was asked.
 */
export async function closeSession(claudeDir: string, close: string, waitMs: number, remove = false, readInfo: (claudeDir: string) => Promise<PipeInfo | null> = readPipeInfo): Promise<boolean | null | "no answer"> {
  const info = await readInfo(claudeDir);
  if (!info) return null;
  let answer: boolean | "no answer" = "no answer";
  const socket = await openPipe(info, (value) => {
    const said = value as Partial<PipeClosed> | null;
    if (said?.type === "closed" && typeof said.closed === "boolean") answer = said.closed;
  });
  if (!socket) return null;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => (socket.destroy(), resolve()), waitMs);
    socket.on("close", () => (clearTimeout(timer), resolve()));
    writeLine(socket, { type: "close", v: 1, token: info.token, close, ...(remove ? { remove: true as const } : {}) } satisfies PipeClose);
  });
  return answer;
}

/** Calls `onLine` with each whole line that comes in on `socket`, parsed; a line that isn't JSON is passed over. */
export function readLines(socket: Socket, onLine: (value: unknown) => void, maxBytes = 1 << 20): void {
  let buffer = "";
  socket.setEncoding("utf8").on("data", (piece: string) => {
    buffer += piece;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const text = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!text) continue;
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        continue;
      }
      onLine(value);
    }
    // A line this long is no line of ours.
    if (buffer.length > maxBytes) socket.destroy();
  });
}

export const writeLine = (socket: Socket, value: unknown) => {
  if (!socket.destroyed && socket.writable) socket.write(JSON.stringify(value) + "\n");
};
