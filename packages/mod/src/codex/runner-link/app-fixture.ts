// Isoplan's app on this computer, as far as its pipe goes, for the tests of what a Codex session's server
// says to it: a real pipe server that keeps what it is told, and answers as the test says.

import net from "node:net";
import { tempRoot } from "../../data-layer/fixture.js";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { newToken, pipeAddress, preparePipe, proofOf, readLines, writeLine, writePipeInfo, type AgentAnswer, type PipeAgentFooter } from "../../pipe/pipe.js";
import { createPipeServer, type PipeServer } from "../../pipe/server.js";

export interface AppHere {
  claudeDir: string;
  events: AgentEvent[];
  footers: Omit<PipeAgentFooter, "type" | "v" | "token">[];
  /** What an event is answered with, when the session is registered. */
  answer(event: AgentEvent): AgentAnswer | Promise<AgentAnswer>;
  /** The note that waits for an agent, by its thread. */
  notes: Map<string, string>;
  server: PipeServer | null;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function appHere(claudeDir = tempRoot()): AppHere {
  const app: AppHere = {
    claudeDir,
    events: [],
    footers: [],
    answer: () => ({}),
    notes: new Map(),
    server: null,
    async start() {
      app.server = await createPipeServer({
        claudeDir,
        onChange: () => {},
        ask: async () => ({ text: "" }),
        log: () => {},
        agentEvent: async (event) => (app.events.push(event), await app.answer(event)),
        agentFooter: async (read) => (app.footers.push(read), {}),
        agentNotes: async ({ thread }) => (app.notes.has(thread) ? { context: app.notes.get(thread)! } : {}),
        agentSession: async () => ({ folder: "/repo", editedFiles: [], hasTurns: false, isNew: true, officesTake: {} }),
      });
    },
    async stop() {
      const { server } = app;
      app.server = null;
      await server?.close();
    },
  };
  return app;
}

/** The app from before Codex sessions: it closes the connection on what it doesn't know. `got` is what it was sent after the token was proved. */
export async function oldApp(claudeDir = tempRoot()): Promise<{ claudeDir: string; got: { type?: string }[]; stop(): Promise<void> }> {
  const got: { type?: string }[] = [];
  const token = newToken();
  const address = pipeAddress(claudeDir);
  await preparePipe(address);
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    readLines(socket, (line) => {
      const message = line as { type?: string; nonce?: string };
      if (message.type === "hi") return writeLine(socket, { type: "proof", proof: proofOf(token, message.nonce!) });
      got.push(message);
      socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(address, resolve));
  await writePipeInfo(claudeDir, { address, token });
  return {
    claudeDir,
    got,
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
