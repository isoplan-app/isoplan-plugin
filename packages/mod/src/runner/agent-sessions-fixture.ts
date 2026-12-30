// What the tests of a Codex session through all of the runner's own parts share: those parts on one
// computer's files, with the real pipe between them and the session.

import path from "node:path";
import { expect } from "vitest";
import { PROMPT_CONTEXT_MAX_BYTES, TOOL_CONTEXT_MAX_BYTES } from "../codex/hook-tool/context-limit.js";
import type { AgentEvent, ForkedFrom } from "../data-layer/agent-events/event.js";
import { createAgentSessions } from "../data-layer/agent-events/sessions.js";
import { defaults, modDir } from "../data-layer/fixture.js";
import { nodeIo } from "../data-layer/io.js";
import { colleagueSessionsPath, createColleagueSessions } from "../multiplayer/colleague-sessions.js";
import { createForks } from "../multiplayer/forks.js";
import { createSessionsMultiplayer } from "../multiplayer/in-sessions.js";
import { createOfficeOfSession } from "../multiplayer/office-of-session.js";
import { createOwnerSessions, ownerSessionsPath } from "../multiplayer/owner-sessions.js";
import { openPipe, readPipeInfo, writeLine } from "../pipe/pipe.js";
import { createPipeServer, type PipeServer } from "../pipe/server.js";
import { createAgentSessionsHere, type AgentSessionsHereOptions } from "./agent-sessions.js";
import { createPairLinks } from "./pair-links.js";

/** What a test's `afterEach` closes, newest first, before it gives up the config folder it stubbed: a report still running reads that. */
export const closing: (() => unknown)[] = [];

/** The parts of a runner that Codex's sessions go through, on this computer's files; made again, a runner that started again. `offices`: how many the computer reports to; `originOf`: what Codex says of a fork it is asked about again. */
export async function runner(claudeDir: string, over: Partial<AgentSessionsHereOptions> = {}, { offices = 1, originOf = async (): Promise<ForkedFrom | null> => null, retryMs = 300, multiplayer = {} as Partial<AgentSessionsHereOptions["multiplayer"]> } = {}) {
  const log: string[] = [];
  const queued: string[] = [];
  const read: object[] = [];
  const sessions = createAgentSessions("codex", { ...nodeIo(), claudeDir, windows: process.platform === "win32", log: (t) => void log.push(t) }, () => defaults);
  await sessions.load();
  const logged = (text: string) => void log.push(text);
  const colleagues = createColleagueSessions({ file: colleagueSessionsPath(claudeDir), log: logged });
  const owners = createOwnerSessions({ file: ownerSessionsPath(claudeDir), log: logged });
  await Promise.all([colleagues.load(), owners.load()]);
  const forks = createForks({ sessions, colleagues, owners, originOf, retryMs, log: logged });
  const office = createOfficeOfSession({ colleagues, owners, offices, mayBeACopy: forks.mayBeACopy });
  const live: [string, boolean][] = [];
  const inMultiplayer = createSessionsMultiplayer({ heardDir: path.join(claudeDir, "isoplan", "heard"), recorded: (session) => owners.servers(session) ?? [], joined: (session, server) => owners.live(session, [server]), watch: () => ({ turnEnded() {}, taken() {}, check: async () => null }), live: (...said) => void live.push(said), log: logged });
  let pipe: PipeServer | null = null;
  const codex = createAgentSessionsHere({
    source: "codex",
    sessions,
    claudeDir,
    appDir: modDir,
    config: async () => defaults,
    hooked: (session) => pipe?.hooked(session) ?? null,
    officeTakes: () => true,
    isOfficeAway: () => false,
    isOfficeUnpaired: () => false,
    onPaired: () => {},
    windows: async () => null,
    queue: async (_session, line) => (queued.push(line), true),
    noteMaxBytes: { tool: TOOL_CONTEXT_MAX_BYTES, prompt: PROMPT_CONTEXT_MAX_BYTES },
    replyRead: async (reply) => void read.push(reply),
    shared: undefined,
    pairLinks: createPairLinks(),
    titled: () => {},
    patterns: async () => [],
    conflicts: { forSession: () => ({ pass: async () => false, connected() {}, took() {}, disconnected() {}, letGo() {}, ended() {} }), ask: async () => ({ text: "" }), openFiles: () => [] },
    multiplayer: { sessions: inMultiplayer, colleagues, office, forks, request: async () => ({ text: "" }), said: { newestTurns: async () => ({ problem: "there is no Codex here" }), beganBy: async () => "person" }, ...multiplayer },
    log: (t) => void log.push(t),
    ...over,
  });
  pipe = await createPipeServer({ claudeDir, onChange: (session) => void codex.rehooked(session), ask: async () => ({ text: "" }), log: (t) => void log.push(t), agentEvent: codex.event, agentFooter: codex.footer, agentWindow: codex.windowOpen, agentNotes: ({ session, thread }) => codex.notesFor(session, thread), agentSession: codex.about, conflicts: ({ session, request }) => codex.conflicts(session, request) });
  const server = pipe;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await codex.reporting.stop();
    await server.close();
  };
  closing.push(stop);
  const info = (await readPipeInfo(claudeDir))!;
  /** One message on a connection of its own, and what came back on it. */
  const say = async (message: object): Promise<Record<string, unknown>[]> => {
    const got: Record<string, unknown>[] = [];
    const socket = (await openPipe(info, (line) => void got.push(line as Record<string, unknown>)))!;
    const closed = new Promise((resolve) => socket.on("close", resolve));
    writeLine(socket, { v: 1, token: info.token, ...message });
    await closed;
    return got;
  };
  return {
    codex,
    sessions,
    queued,
    read,
    log,
    colleagues,
    owners,
    office,
    /** Each time an office said whether a session is in a live multiplayer session. */
    live,
    stop,
    /** The session's own connection, and the lines that came down it. */
    async connect(session: string, cwd: string, more: { multiplayer?: true; agreesOnConflicts?: true } = {}) {
      const lines: Record<string, unknown>[] = [];
      const socket = (await openPipe(info, (line) => void lines.push(line as Record<string, unknown>)))!;
      writeLine(socket, { v: 1, token: info.token, type: "hello", session, source: "codex", cwd, since: 1, messages: false, root: "/plugin", version: "1.0.0", ...more });
      await expect.poll(() => server.hooked(session)).not.toBeNull();
      return { lines, close: () => void socket.destroy() };
    },
    event: async (event: AgentEvent) => (await say({ type: "agent-event", ...event }))[0],
    say,
  };
}
